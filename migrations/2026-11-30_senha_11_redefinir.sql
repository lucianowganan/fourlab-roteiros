-- PARTE 11 — "Esqueci minha senha" sem e-mail: tentativas da Edge Function redefinir-senha.
-- Ninguém lê pelo app (sem regras = só a função, com a chave de serviço). Pode rodar de novo.
create table if not exists public.senha_tentativas (
  id bigint generated always as identity primary key,
  usuario text not null,
  ok boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists senha_tentativas_idx on public.senha_tentativas(usuario, created_at desc);
alter table public.senha_tentativas enable row level security;
select 'Parte 11 ok' as resultado;
