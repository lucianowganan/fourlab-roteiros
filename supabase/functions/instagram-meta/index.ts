// Edge Function: instagram-meta — métricas automáticas do Instagram (API do Instagram com login do Instagram).
// Modos:
//   POST {modo:"auth_url"}   (atleta logado) → URL pra autorizar a conta dele
//   GET  ?code=...&state=... (volta do Instagram) → troca o código por token de 60 dias e salva
//   POST {modo:"sync"} (equipe logada) ou ?modo=sync com header x-cron-secret (rotina diária)
//        → renova tokens perto de vencer, busca os posts e preenche as métricas dos roteiros
// Publicar com "Verify JWT" DESLIGADO (o Instagram volta sem login; a função confere o login ela mesma).
// Secrets: META_APP_ID, META_APP_SECRET (do app Instagram no Meta for Developers), APP_URL (ex.: https://atleta.fourlabnutrition.com.br),
//          CRON_SECRET (texto qualquer, só se usar a rotina diária). URL de redirecionamento a cadastrar no app:
//          https://<PROJETO>.supabase.co/functions/v1/instagram-meta

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const responder = (b: Record<string, unknown>) => new Response(JSON.stringify(b), { status: 200, headers: { ...CORS, "Content-Type": "application/json" } });
const env = (n: string) => Deno.env.get(n) || "";
const REDIRECT = () => `${env("SUPABASE_URL")}/functions/v1/instagram-meta`;
const GRAPH = "https://graph.instagram.com";
// deno-lint-ignore no-explicit-any
type Json = any;

// state assinado (HMAC) pra ninguém conectar uma conta no cadastro de outra pessoa
async function assinar(txt: string) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(env("META_APP_SECRET") + env("SUPABASE_SERVICE_ROLE_KEY")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(txt)));
  return btoa(String.fromCharCode(...sig)).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" }[c] as string));
}
async function getJson(url: string) {
  const r = await fetch(url); const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error(d?.error?.message || d?.error_message || `Instagram respondeu ${r.status}`);
  return d;
}

async function identificar(req: Request, admin: SupabaseClient): Promise<{ id: string } | { erro: string }> {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return { erro: "O login não chegou na função. Saia e entre de novo no painel." };
  if (token.startsWith("sb_") || !token.startsWith("ey")) {
    return { erro: "Chegou a chave pública do site, não o seu login (você está deslogado neste navegador). Saia e entre de novo no painel." };
  }
  const motivos: string[] = [];
  // 1) Jeito padrão: pergunta ao Auth do Supabase
  const r1 = await admin.auth.getUser(token).catch((e) => ({ data: { user: null }, error: e }));
  if (r1.data?.user) return { id: r1.data.user.id };
  if (r1.error) motivos.push(r1.error.message || String(r1.error));
  // 2) Projetos com as novas chaves de assinatura (JWT signing keys): valida o token pelas chaves públicas
  const getClaims = (admin.auth as unknown as { getClaims?: (t: string) => Promise<{ data: { claims?: { sub?: string } } | null; error: { message: string } | null }> }).getClaims;
  if (getClaims) {
    const r2 = await getClaims.call(admin.auth, token).catch((e) => ({ data: null, error: e }));
    if (r2.data?.claims?.sub) return { id: r2.data.claims.sub };
    if (r2.error) motivos.push(r2.error.message || String(r2.error));
  }
  // 3) Último recurso: cliente com a chave pública + o login do usuário
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (anon) {
    const user = createClient(Deno.env.get("SUPABASE_URL")!, anon, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const r3 = await user.auth.getUser().catch((e) => ({ data: { user: null }, error: e }));
    if (r3.data?.user) return { id: r3.data.user.id };
    if (r3.error) motivos.push(r3.error.message || String(r3.error));
  }
  console.error("identificar falhou:", motivos);
  const detalhe = [...new Set(motivos)].join(" / ") || "sem detalhe";
  if (/expired/i.test(detalhe)) return { erro: "Sua sessão expirou — saia e entre de novo no painel." };
  return { erro: `Não consegui confirmar seu login (${detalhe}). Saia e entre de novo no painel; se continuar, me mande esta mensagem.` };
}

// Equipe = logado, sem perfil de atleta e sem cadastro de atleta ligado ao login (mesma regra do eh_equipe() do banco)
async function ehEquipe(admin: SupabaseClient, id: string) {
  const [{ data: perfil }, { data: atleta }] = await Promise.all([
    admin.from("profiles").select("role").eq("id", id).maybeSingle(),
    admin.from("athletes").select("id").eq("auth_user_id", id).limit(1).maybeSingle(),
  ]);
  return perfil?.role !== "atleta" && !atleta;
}

async function callback(admin: SupabaseClient, url: URL) {
  const volta = (q: string) => Response.redirect(`${env("APP_URL") || ""}/atleta-perfil?instagram=${q}#secInstagram`, 302);
  const [athleteId, ts, sig] = (url.searchParams.get("state") || "").split(".");
  if (!athleteId || sig !== await assinar(`${athleteId}.${ts}`) || Date.now() - Number(ts) > 3600_000) return volta("erro");
  const code = url.searchParams.get("code"); if (!code) return volta("cancelado");
  try {
    const f = new FormData();
    f.set("client_id", env("META_APP_ID")); f.set("client_secret", env("META_APP_SECRET")); f.set("grant_type", "authorization_code");
    f.set("redirect_uri", REDIRECT()); f.set("code", code);
    const r = await fetch("https://api.instagram.com/oauth/access_token", { method: "POST", body: f }); const curto = await r.json();
    if (!curto.access_token) throw new Error(curto.error_message || "sem token");
    const longo = await getJson(`${GRAPH}/access_token?grant_type=ig_exchange_token&client_secret=${env("META_APP_SECRET")}&access_token=${curto.access_token}`);
    const eu = await getJson(`${GRAPH}/me?fields=user_id,username&access_token=${longo.access_token}`);
    await admin.from("instagram_contas").upsert({ athlete_id: athleteId, ig_user_id: String(eu.user_id || curto.user_id), username: eu.username || "",
      access_token: longo.access_token, token_expira: new Date(Date.now() + (longo.expires_in || 5184000) * 1000).toISOString(), conectado_em: new Date().toISOString(), erro: "" });
    return volta("ok");
  } catch (e) { console.error(e); return volta("erro"); }
}

// Métricas de um post (tenta o conjunto completo; se a API recusar alguma, cai pro básico)
async function metricas(media: Json, token: string) {
  const base = { likes: media.like_count || 0, comments: media.comments_count || 0 } as Record<string, number>;
  for (const lista of ["views,reach,likes,comments,shares,saved", "reach,likes,comments,shares,saved", "reach,saved"]) {
    try {
      const d = await getJson(`${GRAPH}/${media.id}/insights?metric=${lista}&access_token=${token}`);
      for (const m of d.data || []) base[m.name] = m.values?.[0]?.value ?? m.total_value?.value ?? 0;
      return base;
    } catch { /* tenta a próxima lista */ }
  }
  return base;
}

async function sincronizar(admin: SupabaseClient, soAtleta?: string) {
  let q = admin.from("instagram_contas").select("*"); if (soAtleta) q = q.eq("athlete_id", soAtleta);
  const { data: contas } = await q;
  const desde = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  let atualizados = 0;
  for (const c of contas || []) {
    try {
      let token = c.access_token;
      if (c.token_expira && new Date(c.token_expira).getTime() - Date.now() < 10 * 864e5) {   // renova antes de vencer
        const n = await getJson(`${GRAPH}/refresh_access_token?grant_type=ig_refresh_token&access_token=${token}`);
        token = n.access_token; await admin.from("instagram_contas").update({ access_token: token, token_expira: new Date(Date.now() + (n.expires_in || 5184000) * 1000).toISOString() }).eq("athlete_id", c.athlete_id);
      }
      const posts = (await getJson(`${GRAPH}/me/media?fields=id,permalink,timestamp,like_count,comments_count&limit=50&access_token=${token}`)).data || [];
      const { data: ents } = await admin.from("entries").select("id, post_date, ig_media_id, post_url").eq("athlete_id", c.athlete_id).gte("post_date", desde).lte("post_date", new Date().toISOString().slice(0, 10));
      const usados = new Set((ents || []).map((e: Json) => e.ig_media_id).filter(Boolean));
      for (const e of ents || []) {
        // casa o roteiro com o post: pelo id já ligado, pelo link colado, ou pelo post mais próximo da data (até 2 dias)
        let m = posts.find((p: Json) => p.id === e.ig_media_id) || (e.post_url && posts.find((p: Json) => e.post_url.includes(p.permalink?.split("/").filter(Boolean).pop())));
        if (!m) m = posts.filter((p: Json) => !usados.has(p.id)).map((p: Json) => ({ p, d: Math.abs(new Date(p.timestamp).getTime() - new Date(e.post_date + "T12:00:00").getTime()) }))
          .filter((x: Json) => x.d <= 2 * 864e5).sort((a: Json, b: Json) => a.d - b.d)[0]?.p;
        if (!m) continue;
        usados.add(m.id);
        const k = await metricas(m, token);
        await admin.from("entries").update({ ig_media_id: m.id, post_url: m.permalink || e.post_url, postou: "sim", metricas_auto_em: new Date().toISOString(),
          metric_views: k.views || k.reach || 0, metric_likes: k.likes || 0, metric_comments: k.comments || 0, metric_shares: k.shares || 0, metric_saves: k.saved || 0 }).eq("id", e.id);
        atualizados++;
      }
      await admin.from("instagram_contas").update({ ultimo_sync: new Date().toISOString(), erro: "" }).eq("athlete_id", c.athlete_id);
    } catch (err) { await admin.from("instagram_contas").update({ erro: String((err as Error).message).slice(0, 300) }).eq("athlete_id", c.athlete_id); }
  }
  return { contas: (contas || []).length, atualizados };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
  const url = new URL(req.url);
  try {
    if (req.method === "GET" && url.searchParams.has("state")) return await callback(admin, url);
    if (url.searchParams.get("modo") === "sync") {
      if (!env("CRON_SECRET") || req.headers.get("x-cron-secret") !== env("CRON_SECRET")) return responder({ error: "Não autorizado." });
      return responder(await sincronizar(admin));
    }
    if (!env("META_APP_ID") || !env("META_APP_SECRET")) return responder({ error: "Faltam os secrets META_APP_ID e META_APP_SECRET nas Edge Functions." });
    const quem = await identificar(req, admin); if ("erro" in quem) return responder({ error: quem.erro });
    const body = await req.json().catch(() => ({}));
    const equipe = await ehEquipe(admin, quem.id);
    if (body.modo === "sync") {
      if (!equipe) return responder({ error: "Só a equipe pode atualizar todos." });
      return responder(await sincronizar(admin, body.athleteId || undefined));
    }
    if (body.modo === "auth_url") {
      const { data: a } = await admin.from("athletes").select("id").eq("auth_user_id", quem.id).maybeSingle();
      if (!a) return responder({ error: "Só o atleta conecta o próprio Instagram, pelo login dele." });
      const state = `${a.id}.${Date.now()}`;
      const p = new URLSearchParams({ client_id: env("META_APP_ID"), redirect_uri: REDIRECT(), response_type: "code",
        scope: "instagram_business_basic,instagram_business_manage_insights", state: `${state}.${await assinar(state)}` });
      return responder({ url: `https://www.instagram.com/oauth/authorize?${p}` });
    }
    if (body.modo === "desconectar") {
      const { data: a } = await admin.from("athletes").select("id").eq("auth_user_id", quem.id).maybeSingle();
      const alvo = equipe ? body.athleteId : a?.id; if (!alvo) return responder({ error: "Cadastro não encontrado." });
      await admin.from("instagram_contas").delete().eq("athlete_id", alvo); return responder({ ok: true });
    }
    return responder({ error: "Modo inválido." });
  } catch (err) { console.error(err); return responder({ error: `Erro inesperado: ${(err as Error)?.message || err}` }); }
});
