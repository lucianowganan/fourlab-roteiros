-- ============================================================
-- Cupons de evento (ASP Experience — AURA + FourLab): 20%, 1 uso, 1 por pessoa.
-- A pessoa acessa atleta.fourlabnutrition.com.br/asp, digita o telefone (ou o nome completo) e vê o cupom dela.
-- Os cupons são criados na Yampi pela função criar-cupons-evento. Rodar no SQL Editor. Idempotente.
-- ============================================================
create table if not exists public.evento_cupons (
  id uuid primary key default gen_random_uuid(),
  evento text not null,
  nome text not null,
  telefone text not null,            -- só dígitos, com DDD
  cupom text not null unique,
  desconto integer not null default 20,
  criado_yampi boolean not null default false,
  erro text not null default '',
  created_at timestamptz not null default now(),
  unique (evento, telefone)
);
alter table public.evento_cupons enable row level security;
drop policy if exists "equipe gerencia cupons de evento" on public.evento_cupons;
create policy "equipe gerencia cupons de evento" on public.evento_cupons for all to authenticated
  using (public.eh_equipe()) with check (public.eh_equipe());

-- Busca pública: devolve só o cupom DA pessoa (telefone com DDD, ou nome completo exato)
create or replace function public.buscar_cupom_evento(p_evento text, p_busca text)
returns table (nome text, cupom text, desconto integer)
language sql stable security definer set search_path = public as $$
  with b as (select regexp_replace(coalesce(p_busca,''), '\D', '', 'g') d,
                    lower(regexp_replace(translate(trim(coalesce(p_busca,'')), 'ÁÀÂÃÉÊÍÓÔÕÚÇáàâãéêíóôõúç', 'AAAAEEIOOOUCaaaaeeiooouc'), '\s+', ' ', 'g')) n)
  select split_part(c.nome, ' ', 1), c.cupom, c.desconto
    from public.evento_cupons c, b
   where c.evento = p_evento and c.criado_yampi
     and ( (length(b.d) >= 10 and right(c.telefone, 11) = right(b.d, 11))
        or (length(b.n) >= 5 and lower(translate(c.nome, 'ÁÀÂÃÉÊÍÓÔÕÚÇáàâãéêíóôõúç', 'AAAAEEIOOOUCaaaaeeiooouc')) = b.n) )
   limit 1;
$$;
revoke all on function public.buscar_cupom_evento(text, text) from public;
grant execute on function public.buscar_cupom_evento(text, text) to anon, authenticated;

-- Ganhadores da roleta (ASP Experience)
insert into public.evento_cupons (evento, nome, telefone, cupom) values
  ('asp', 'Larissa Nunes',      '11964772406', 'ASPLARISSA2406'),
  ('asp', 'Amanda Camargo',     '19992677442', 'ASPAMANDA7442'),
  ('asp', 'Shirley Couto',      '11949699140', 'ASPSHIRLEY9140'),
  ('asp', 'Tayla Franquilino',  '19994830673', 'ASPTAYLA0673'),
  ('asp', 'Isaías de França',   '19993832846', 'ASPISAIAS2846'),
  ('asp', 'Nathan Carlos',      '19994238156', 'ASPNATHAN8156'),
  ('asp', 'Maurício Truffi',    '11998908228', 'ASPMAURICIO8228')
on conflict (evento, telefone) do nothing;
