-- Painel da Unxet (/admin) só com verificação em duas etapas (app autenticador).
--
-- O painel cria e apaga empresas e mexe em assinaturas: senha sozinha não basta.
-- Depois da senha, o painel pede o código de 6 dígitos (ou faz o cadastro do app
-- autenticador na primeira vez). Uma sessão que passou pelo código tem
-- aal = 'aal2' no JWT; aqui o banco passa a exigir isso de toda função do painel.
--
-- 1. public.is_platform_admin(): admin da plataforma E sessão com código.
--    Funções novas do painel devem usar esta (ou platform_assert_admin()).
-- 2. Reescreve as funções que já existem e checam
--    "pa.user_id = auth.uid()" em platform_admins, acrescentando o aal2.
--    É feito lendo a definição atual de cada uma, para não copiar corpos
--    enormes e não desfazer mudanças que vieram depois.
-- 3. Regra de update do aviso de manutenção (platform_settings) idem.
--
-- platform_admins continua legível só na própria linha, sem exigir aal2: o
-- painel precisa saber, logo depois da senha, se a pessoa é da equipe para
-- então pedir o código.
--
-- Perdeu o celular? No Supabase: Authentication > Users > a pessoa > apagar o
-- fator MFA. No próximo login o painel pede para cadastrar de novo.
--
-- Era a 20261217000000 na develop (que tem essa versão gravada para ela).
-- Depois das cópias 20261218 a 20261220: reescreve também as funções do
-- painel que elas recriam.
-- Versões 20261215 a 20261223: a produção e a develop gravaram migrations
-- diferentes nas versões 20261215, 20261216 e 20261217 (hotfixes da main x
-- features da develop). O CLI compara só a versão, então as da main ganharam
-- cópias em 20261218 a 20261220 (para rodarem também na develop) e as da
-- develop foram para 20261221 (MFA do painel), 20261222 (catálogo) e
-- 20261223 (memória da IA). Todas podem rodar de novo sem efeito.

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
     and coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
     and exists (select 1 from public.platform_admins pa where pa.user_id = auth.uid());
$$;

revoke execute on function public.is_platform_admin() from public, anon;
grant execute on function public.is_platform_admin() to authenticated;

do $$
declare
  r record;
  v_def text;
  v_count int := 0;
  v_old constant text := 'pa.user_id = auth.uid()';
  v_new constant text := 'pa.user_id = auth.uid() and coalesce(auth.jwt() ->> ''aal'', '''') = ''aal2''';
begin
  for r in
    select p.oid, p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and p.proname <> 'is_platform_admin'
      and p.prosrc like '%platform_admins pa where ' || v_old || '%'
      -- já reescrita (rodar a migration de novo não duplica a condição)
      and p.prosrc not like '%' || v_new || '%'
  loop
    v_def := replace(pg_get_functiondef(r.oid), v_old, v_new);
    execute v_def;
    v_count := v_count + 1;
    raise notice 'MFA exigido em public.%', r.proname;
  end loop;
  raise notice '% funções do painel passaram a exigir o código', v_count;
end
$$;

-- Nenhuma função do painel pode ter ficado sem a exigência
do $$
declare
  v_missing text;
begin
  select string_agg(p.proname, ', ') into v_missing
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prosrc like '%from public.platform_admins pa where pa.user_id = auth.uid()%'
    and p.prosrc not like '%auth.jwt() ->> ''aal''%';
  if v_missing is not null then
    raise exception 'Funções do painel sem MFA: %', v_missing;
  end if;
end
$$;

drop policy if exists platform_settings_update_admin on public.platform_settings;
create policy platform_settings_update_admin
  on public.platform_settings
  for update
  to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());
