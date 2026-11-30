// Edge Function "redefinir-senha": "Esqueci minha senha" sem e-mail (atletas, parceiros e creators).
// A pessoa confirma quem é com usuário (ou e-mail do cadastro) + CPF + 4 últimos dígitos do WhatsApp cadastrado e escolhe a nova senha.
// Máximo de 5 tentativas erradas por usuário a cada hora (tabela senha_tentativas). Não precisa estar logado.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const responder = (b: Record<string, unknown>) => new Response(JSON.stringify(b), { status: 200, headers: { ...CORS, "Content-Type": "application/json" } });
const dig = (v: unknown) => String(v || "").replace(/\D/g, "");
const NAO_CONFERE = "Os dados não conferem com o cadastro. Confira o usuário, o CPF e o WhatsApp.";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { usuario: u, cpf, whats4, nova } = await req.json();
    const digitado = String(u || "").trim().toLowerCase().replace(/\s+/g, "");
    const porEmail = /^[^@]+@[^@]+\.[^@]+$/.test(digitado) && !digitado.endsWith(".internal");
    const usuario = porEmail ? digitado : digitado.replace(/@.*$/, "");
    const senha = String(nova || "");
    if (!usuario || dig(cpf).length !== 11 || dig(whats4).length !== 4) return responder({ error: "Preencha usuário, CPF e os 4 últimos dígitos do WhatsApp." });
    if (senha.length < 6) return responder({ error: "A nova senha precisa ter pelo menos 6 caracteres." });

    // trava: 5 tentativas erradas por usuário na última hora
    const umaHora = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await admin.from("senha_tentativas").select("id", { count: "exact", head: true }).eq("usuario", usuario).eq("ok", false).gte("created_at", umaHora);
    if ((count || 0) >= 5) return responder({ error: "Muitas tentativas. Espere 1 hora ou fale com o time FourLab." });
    const registrar = (ok: boolean) => admin.from("senha_tentativas").insert({ usuario, ok });

    // creator (portal /creators) ou atleta/parceiro (painel)
    let alvo: { auth: string | null; cpf: string; whats: string } | null = null;
    const filtro = <T extends { eq: Function; ilike: Function }>(q: T) => (porEmail ? q.ilike("email", usuario) : q.eq("username", usuario));   // e-mail sem diferenciar maiúsculas
    const { data: c } = await filtro(admin.from("creators").select("auth_user_id, cpf, whatsapp")).not("auth_user_id", "is", null).limit(1).maybeSingle();
    if (c) alvo = { auth: c.auth_user_id, cpf: dig(c.cpf), whats: dig(c.whatsapp) };
    else {
      const { data: a } = await filtro(admin.from("athletes").select("id, auth_user_id, whatsapp")).not("auth_user_id", "is", null).limit(1).maybeSingle();
      if (a) {
        const { data: cad } = await admin.from("atleta_cadastro").select("cpf").eq("athlete_id", a.id).maybeSingle();
        alvo = { auth: a.auth_user_id, cpf: dig(cad?.cpf), whats: dig(a.whatsapp) };
      }
    }
    if (!alvo || !alvo.auth || !alvo.cpf || alvo.whats.length < 4 || alvo.cpf !== dig(cpf) || !alvo.whats.endsWith(dig(whats4))) {
      await registrar(false);
      if (alvo && alvo.auth && (!alvo.cpf || alvo.whats.length < 4)) return responder({ error: "Seu cadastro está sem CPF ou WhatsApp. Peça a troca de senha pro time FourLab." });
      return responder({ error: NAO_CONFERE });
    }
    const { error } = await admin.auth.admin.updateUserById(alvo.auth, { password: senha });
    if (error) return responder({ error: `Não deu pra trocar a senha: ${error.message}` });
    await registrar(true);
    return responder({ ok: true });
  } catch (err) {
    console.error(err);
    return responder({ error: "Erro inesperado. Tente de novo." });
  }
});
