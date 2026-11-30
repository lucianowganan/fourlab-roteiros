-- PARTE 12 — Login com o e-mail do cadastro (além do usuário). Pode rodar de novo.
-- Atletas e creators entram com um e-mail interno (usuario@...internal). Esta função troca o e-mail
-- do cadastro pelo login interno. Devolve vazio se não achar (aí o login usa o e-mail digitado: contas da equipe).
create or replace function public.login_por_email(p_email text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select c.username || '@creators.fourlabnutri.internal' from public.creators c
      where lower(c.email) = lower(trim(p_email)) and coalesce(c.username,'') <> '' and c.auth_user_id is not null limit 1),
    (select a.username || '@atletas.fourlabnutri.internal' from public.athletes a
      where lower(a.email) = lower(trim(p_email)) and coalesce(a.username,'') <> '' and a.auth_user_id is not null limit 1),
    '');
$$;
revoke all on function public.login_por_email(text) from public;
grant execute on function public.login_por_email(text) to anon, authenticated;
select 'Parte 12 ok' as resultado;
