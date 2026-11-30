-- Programa FourLab Creators · PARTE 10 — pauta do mês (calendário de conteúdos) e relatório de acompanhamento.
-- Pode rodar de novo. As pautas de exemplo (dezembro) são cadastradas pelo próprio app.

-- Calendário: novo tipo "tema" (tema da semana) com produto sugerido, caminhos e direção dos stories
alter table public.creator_calendario add column if not exists produto text not null default '';
alter table public.creator_calendario add column if not exists caminhos text not null default '';
alter table public.creator_calendario add column if not exists stories text not null default '';
alter table public.creator_calendario drop constraint if exists creator_calendario_tipo_check;
alter table public.creator_calendario add constraint creator_calendario_tipo_check
  check (tipo in ('data','campanha','prova','tema'));

-- Cabeçalho da pauta de cada mês (objetivo, frequência, orientações e o PDF pra baixar)
create table if not exists public.creator_pauta_mes (
  ym text primary key,                       -- AAAA-MM
  titulo text not null default '',
  objetivo text not null default '',
  frequencia text not null default '',
  orientacoes text not null default '',
  pdf_url text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.creator_pauta_mes enable row level security;
drop policy if exists "equipe gerencia pauta creators" on public.creator_pauta_mes;
create policy "equipe gerencia pauta creators" on public.creator_pauta_mes for all to authenticated
  using (public.eh_equipe()) with check (public.eh_equipe());
drop policy if exists "creators leem pauta" on public.creator_pauta_mes;
create policy "creators leem pauta" on public.creator_pauta_mes for select to authenticated
  using (public.meu_creator_id() is not null);

-- Relatório de acompanhamento: status, leitura rápida e análise de cada creator por semana.
-- Tabela só da equipe (o creator NÃO vê estas anotações no portal).
create table if not exists public.creator_relatorio (
  creator_id uuid not null references public.creators(id) on delete cascade,
  etapa text not null,
  semana integer not null,
  status text not null default '',          -- vazio = automático; completa, parcial, pendente, iniciar, compensacao
  leitura text not null default '',
  analise text not null default '',
  updated_at timestamptz not null default now(),
  primary key (creator_id, etapa, semana)
);
alter table public.creator_relatorio enable row level security;
drop policy if exists "equipe gerencia relatorio creators" on public.creator_relatorio;
create policy "equipe gerencia relatorio creators" on public.creator_relatorio for all to authenticated
  using (public.eh_equipe()) with check (public.eh_equipe());

select 'Parte 10 ok' as resultado;
