-- ============================================================
-- Integração Instagram (Meta): métricas automáticas no Acompanhamento.
--   - instagram_contas: conta conectada de cada atleta. O TOKEN nunca sai do banco:
--     a tabela não tem regra de leitura pro app; só a função instagram-meta (chave de serviço) usa.
--   - instagram_status(): o que o app pode ver (usuário, datas, erro) — equipe vê todos, atleta só o dele.
--   - entries: id do post no Instagram e quando as métricas vieram sozinhas.
-- Rodar no SQL Editor do Supabase. É idempotente.
-- ============================================================

create table if not exists public.instagram_contas (
  athlete_id uuid primary key references public.athletes(id) on delete cascade,
  ig_user_id text not null default '',
  username text not null default '',
  access_token text not null default '',
  token_expira timestamptz,
  conectado_em timestamptz not null default now(),
  ultimo_sync timestamptz,
  erro text not null default ''
);
alter table public.instagram_contas enable row level security;   -- sem políticas: só a chave de serviço lê

create or replace function public.instagram_status()
returns table (athlete_id uuid, username text, conectado_em timestamptz, ultimo_sync timestamptz, token_expira timestamptz, erro text)
language sql stable security definer set search_path = public as $$
  select c.athlete_id, c.username, c.conectado_em, c.ultimo_sync, c.token_expira, c.erro
    from public.instagram_contas c
   where public.eh_equipe() or c.athlete_id = public.meu_cadastro_id();
$$;
revoke all on function public.instagram_status() from public, anon;
grant execute on function public.instagram_status() to authenticated;

alter table public.entries add column if not exists ig_media_id text not null default '';
alter table public.entries add column if not exists post_url text not null default '';
alter table public.entries add column if not exists metricas_auto_em timestamptz;

-- Atualização diária automática (opcional): troque <PROJETO> e <CRON_SECRET> e rode este bloco.
-- create extension if not exists pg_cron; create extension if not exists pg_net;
-- select cron.schedule('instagram-sync-diario', '0 9 * * *', $$
--   select net.http_post(url := 'https://<PROJETO>.supabase.co/functions/v1/instagram-meta?modo=sync',
--     headers := '{"x-cron-secret":"<CRON_SECRET>","Content-Type":"application/json"}'::jsonb, body := '{}'::jsonb) $$);
