// Edge Function "criar-cupons-evento": cria na Yampi os cupons de evento que ainda não existem (tabela evento_cupons).
// Cada cupom: desconto % do registro, 1 uso, site todo. Só a equipe chama.  Entrada: { evento: "asp" }
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const responder = (b: Record<string, unknown>) => new Response(JSON.stringify(b), { status: 200, headers: { ...CORS, "Content-Type": "application/json" } });
const env = (...n: string[]) => n.map((x) => Deno.env.get(x)).find((v) => v && v.trim()) || "";
const BASE = (env("YAMPI_BASE_URL") || "https://api.dooki.com.br/v2") + "/" + (env("YAMPI_ALIAS") || "fourlab");
const CAMINHO = env("YAMPI_CUPONS_PATH") || "/pricing/promocodes";   // dá pra trocar por secret sem mexer no código

async function yampi(metodo: string, caminho: string, corpo?: unknown) {
  const token = env("YAMPI_USER_TOKEN", "YAMPI_TOKEN", "YAMPI_API_TOKEN"), segredo = env("YAMPI_USER_SECRET_KEY", "YAMPI_SECRET_KEY", "YAMPI_SECRET");
  if (!token || !segredo) throw new Error("Faltam as credenciais da Yampi nos secrets das Edge Functions.");
  const r = await fetch(BASE + caminho, { method: metodo, headers: { "User-Token": token, "User-Secret-Key": segredo, "Content-Type": "application/json", Accept: "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const det = d?.errors ? Object.entries(d.errors).map(([k, v]) => `${k}: ${[v].flat().join(" ")}`).join(" | ") : (d?.message || d?.error || "sem detalhe");
    throw new Error(`Yampi respondeu ${r.status} em ${caminho}: ${det}`);
  }
  return d;
}
async function existe(codigo: string) {
  const d = await yampi("GET", `${CAMINHO}?q=${encodeURIComponent(codigo)}&limit=50`);
  return (d?.data || []).some((c: { code?: string }) => String(c?.code || "").toUpperCase() === codigo);
}
// deno-lint-ignore no-explicit-any
let modelo: any = undefined;   // um cupom que já existe na Yampi, usado como molde dos campos obrigatórios
async function criar(codigo: string, pct: number, usos: number | null, descricao: string) {
  if (modelo === undefined) modelo = (await yampi("GET", `${CAMINHO}?limit=1`).catch(() => null))?.data?.[0] || null;
  const base: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(modelo || {})) if (v !== null && typeof v !== "object" && !/^(id|created|updated|deleted|used|uses_count|usages_count)/.test(k)) base[k] = v;
  const dt = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");
  base.start_at = dt(new Date(Date.now() - 864e5)); base.end_at = dt(new Date(Date.now() + 60 * 864e5));   // válido por 60 dias
  const corpo: Record<string, unknown> = { ...base, code: codigo, name: descricao, description: descricao, value: pct, type: "p", active: true, auto_apply: false };
  if (usos) { corpo.usages_limit = usos; corpo.max_uses = usos; corpo.uses_per_customer = usos; }
  return await yampi("POST", CAMINHO, corpo);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    const { data: u } = await admin.auth.getUser(token);
    const uid = u?.user?.id; if (!uid) return responder({ error: "Faça login no painel." });
    const [{ data: p }, { data: at }] = await Promise.all([admin.from("profiles").select("role").eq("id", uid).maybeSingle(),
      admin.from("athletes").select("id").eq("auth_user_id", uid).limit(1).maybeSingle()]);
    if (p?.role === "atleta" || at) return responder({ error: "Só a equipe FourLab." });
    const body = await req.json().catch(() => ({}));
    const { data: lista } = await admin.from("evento_cupons").select("*").eq("evento", String(body.evento || "asp")).eq("criado_yampi", false);
    const res = [];
    for (const c of lista || []) {
      try {
        if (!(await existe(c.cupom))) await criar(c.cupom, c.desconto, 1, `Evento ${c.evento.toUpperCase()} — ${c.nome}`);
        await admin.from("evento_cupons").update({ criado_yampi: true, erro: "" }).eq("id", c.id); res.push({ cupom: c.cupom, ok: true });
      } catch (e) { const m = String((e as Error).message); await admin.from("evento_cupons").update({ erro: m }).eq("id", c.id); res.push({ cupom: c.cupom, ok: false, erro: m }); }
    }
    return responder({ resultados: res });
  } catch (err) { return responder({ error: `Erro inesperado: ${(err as Error)?.message || err}` }); }
});
