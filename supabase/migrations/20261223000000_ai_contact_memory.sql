-- =============================================================================
-- Memória da IA entre atendimentos
--
-- 1. name_confirmed_at: contacts.name começa com o nome do perfil do WhatsApp,
--    que pode não ser o nome real ("Jp 🔥", "Loja do Zé"). Quando a equipe
--    muda o nome na Carteira de clientes (contact_update), o nome passa a ser
--    confirmado e a IA usa sem perguntar.
-- 2. ai_name: o nome que o cliente disse para a IA (ferramenta
--    salvar_nome_cliente do bot-engine). Só a IA usa: o nome do cadastro é o
--    que a equipe escolheu e a IA nunca muda.
-- 3. ai_summary / ai_summary_until: resumo dos atendimentos anteriores, feito
--    pela IA na primeira resposta de um atendimento novo, com as mensagens até
--    ai_summary_until. No atendimento seguinte, só as mensagens depois dessa
--    data entram no resumo novo.
--
-- Só as edge functions (service role) escrevem nessas colunas.
-- contact_update é a mesma da 20261128000000, mais o name_confirmed_at.
--
-- Ordem de deploy: esta migration, depois as functions (bot-engine).
--
-- Era a 20261216000000 (a develop tem essa versão gravada para ela).
-- Versões 20261215 a 20261223: a produção e a develop gravaram migrations
-- diferentes nas versões 20261215, 20261216 e 20261217 (hotfixes da main x
-- features da develop). O CLI compara só a versão, então as da main ganharam
-- cópias em 20261218 a 20261220 (para rodarem também na develop) e as da
-- develop foram para 20261221 (MFA do painel), 20261222 (catálogo) e
-- 20261223 (memória da IA). Todas podem rodar de novo sem efeito.
-- =============================================================================

begin;

alter table public.contacts
  add column if not exists name_confirmed_at timestamptz,
  add column if not exists ai_name text,
  add column if not exists ai_summary text,
  add column if not exists ai_summary_until timestamptz;

alter table public.contacts
  drop constraint if exists contacts_ai_name_length,
  add constraint contacts_ai_name_length check (ai_name is null or char_length(ai_name) <= 80),
  drop constraint if exists contacts_ai_summary_length,
  add constraint contacts_ai_summary_length check (ai_summary is null or char_length(ai_summary) <= 4000);

create or replace function public.contact_update(
  p_contact_id uuid,
  p_name text,
  p_phone text,
  p_email text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contact public.contacts%rowtype;
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_international boolean := btrim(coalesce(p_phone, '')) like '+%';
  v_phone text := ltrim(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), '0');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_old_phone text;
  v_duplicate text;
begin
  if auth.uid() is null then
    raise exception 'Não autorizado';
  end if;

  select * into v_contact from public.contacts where id = p_contact_id for update;
  if not found
     or v_contact.clinic_id is null
     or not public.has_clinic_permission(v_contact.clinic_id, 'contacts.view') then
    raise exception 'Cliente não encontrado.';
  end if;

  if v_name is null then
    raise exception 'Informe o nome do cliente.';
  end if;
  if char_length(v_name) > 120 then
    raise exception 'O nome pode ter no máximo 120 caracteres.';
  end if;

  if v_email is not null and (char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'E-mail inválido.';
  end if;

  v_old_phone := regexp_replace(coalesce(v_contact.phone, ''), '\D', '', 'g');

  -- Brasil sem o código do país: completa com 55
  if not v_international
     and (char_length(v_phone) = 10
          or (char_length(v_phone) = 11 and substr(v_phone, 3, 1) = '9')) then
    v_phone := '55' || v_phone;
  end if;

  if v_phone = '' then
    -- Cliente sem telefone (ex.: Instagram) continua sem; não dá para apagar
    -- o telefone de quem tem
    if v_old_phone <> '' then
      raise exception 'Informe o telefone com DDD.';
    end if;
  elsif v_phone <> v_old_phone then
    if v_phone !~ '^\d{10,15}$' then
      raise exception 'Telefone inválido. Use DDD e número; para outro país, escolha o país ao lado do número.';
    end if;

    select coalesce(nullif(btrim(c.name), ''), c.phone) into v_duplicate
      from public.contacts c
     where c.clinic_id = v_contact.clinic_id
       and c.id <> v_contact.id
       and (
         regexp_replace(coalesce(c.phone, ''), '\D', '', 'g') = v_phone
         or c.meta_contact_id = v_phone
       )
     limit 1;
    if v_duplicate is not null then
      raise exception 'Já existe um cliente com este telefone: %.', v_duplicate;
    end if;
  end if;

  update public.contacts
     set name = v_name,
         -- Nome digitado pela equipe: a IA usa sem perguntar de novo
         name_confirmed_at = case
           when v_name is distinct from v_contact.name then now()
           else name_confirmed_at
         end,
         email = v_email,
         phone = case when v_phone = '' or v_phone = v_old_phone then phone else v_phone end,
         meta_contact_id = case
           when v_phone <> '' and v_phone <> v_old_phone and meta_contact_id = v_contact.phone then v_phone
           else meta_contact_id
         end,
         updated_at = now()
   where id = v_contact.id;
end;
$$;

revoke execute on function public.contact_update(uuid, text, text, text) from public, anon;
grant execute on function public.contact_update(uuid, text, text, text) to authenticated;

commit;
