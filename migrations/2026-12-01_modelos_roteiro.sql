-- Modelos de estrutura de roteiro salvos (troca de estilo sem perder o anterior). Idempotente.
create table if not exists public.ia_modelos_roteiro (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  estrutura text not null default '',
  autor text not null default '',
  created_at timestamptz not null default now()
);
alter table public.ia_modelos_roteiro enable row level security;
drop policy if exists "equipe gerencia modelos de roteiro" on public.ia_modelos_roteiro;
create policy "equipe gerencia modelos de roteiro" on public.ia_modelos_roteiro for all to authenticated
  using (public.eh_equipe()) with check (public.eh_equipe());
