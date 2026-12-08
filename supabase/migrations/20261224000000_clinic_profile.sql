-- =============================================================================
-- Dados da empresa (Configurações > Dados da empresa)
--
-- clinics só tinha o nome. Entram razão social, CNPJ/CPF, telefone, e-mail,
-- site e endereço. Quem edita é o Administrador da empresa (Configurações é
-- só admin, como decidido nos cargos personalizados).
--
-- Escrita: só pela clinic_update_profile (security definer), que confere o
-- admin e valida os campos. O app perde INSERT/UPDATE/DELETE direto na tabela
-- (nada no front escrevia nela; o onboarding cria a empresa por função
-- security definer). anon não tem motivo para tocar na tabela.
--
-- Segmento (segment): define os campos extras do Catálogo (Imobiliária,
-- Veículos, Moda e roupas ou Outro). Lista igual a SEGMENTS em
-- supabase/functions/_shared/catalogSegments.ts.
--
-- Leitura: a linha inteira continua só do admin (documento, telefone e
-- endereço são dados do dono). O resto da equipe lê nome e segmento por
-- clinic_member_summary, e o topo do app passa a mostrar o nome da empresa.
-- =============================================================================

begin;

alter table public.clinics
  add column if not exists legal_name text,
  add column if not exists document text,
  add column if not exists phone text,
  add column if not exists email text,
  add column if not exists website text,
  add column if not exists postal_code text,
  add column if not exists street text,
  add column if not exists street_number text,
  add column if not exists complement text,
  add column if not exists neighborhood text,
  add column if not exists city text,
  add column if not exists state text,
  add column if not exists updated_at timestamptz,
  add column if not exists segment text not null default 'general';

alter table public.clinics
  drop constraint if exists clinics_name_length,
  add constraint clinics_name_length check (char_length(btrim(name)) between 1 and 120) not valid,
  drop constraint if exists clinics_document_format,
  add constraint clinics_document_format check (document is null or document ~ '^(\d{11}|\d{14})$'),
  drop constraint if exists clinics_phone_format,
  add constraint clinics_phone_format check (phone is null or phone ~ '^\d{10,15}$'),
  drop constraint if exists clinics_email_length,
  add constraint clinics_email_length check (email is null or char_length(email) <= 254),
  drop constraint if exists clinics_website_length,
  add constraint clinics_website_length check (website is null or char_length(website) <= 200),
  drop constraint if exists clinics_postal_code_format,
  add constraint clinics_postal_code_format check (postal_code is null or postal_code ~ '^\d{8}$'),
  drop constraint if exists clinics_segment_valid,
  add constraint clinics_segment_valid check (segment in ('general', 'real_estate', 'vehicles', 'fashion')),
  drop constraint if exists clinics_state_format,
  add constraint clinics_state_format check (state is null or state ~ '^[A-Z]{2}$');

-- Leitura da linha inteira (documento, telefone, endereço): só o admin, como
-- antes. A regra "admins can view clinics" continua valendo.
drop policy if exists "members can view own clinic" on public.clinics;

-- O resto da equipe lê só o nome (topo do app) e o segmento (campos do
-- Catálogo) da própria empresa
create or replace function public.clinic_member_summary(p_clinic_id uuid)
returns table (id uuid, name text, segment text)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.name, c.segment
    from public.clinics c
   where c.id = p_clinic_id
     and public.is_clinic_member(p_clinic_id);
$$;

revoke execute on function public.clinic_member_summary(uuid) from public, anon;
grant execute on function public.clinic_member_summary(uuid) to authenticated;

revoke all on table public.clinics from anon;
revoke insert, update, delete, truncate, trigger, references on table public.clinics from authenticated;
grant select on table public.clinics to authenticated;

create or replace function public.clinic_update_profile(
  p_clinic_id uuid,
  p_profile jsonb
)
returns public.clinics
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.clinics%rowtype;
  v_name text := nullif(btrim(coalesce(p_profile->>'name', '')), '');
  v_legal_name text := nullif(btrim(coalesce(p_profile->>'legal_name', '')), '');
  v_document text := nullif(regexp_replace(coalesce(p_profile->>'document', ''), '\D', '', 'g'), '');
  v_phone text := nullif(regexp_replace(coalesce(p_profile->>'phone', ''), '\D', '', 'g'), '');
  v_email text := nullif(lower(btrim(coalesce(p_profile->>'email', ''))), '');
  v_website text := nullif(btrim(coalesce(p_profile->>'website', '')), '');
  v_postal_code text := nullif(regexp_replace(coalesce(p_profile->>'postal_code', ''), '\D', '', 'g'), '');
  v_street text := nullif(btrim(coalesce(p_profile->>'street', '')), '');
  v_street_number text := nullif(btrim(coalesce(p_profile->>'street_number', '')), '');
  v_complement text := nullif(btrim(coalesce(p_profile->>'complement', '')), '');
  v_neighborhood text := nullif(btrim(coalesce(p_profile->>'neighborhood', '')), '');
  v_city text := nullif(btrim(coalesce(p_profile->>'city', '')), '');
  v_state text := nullif(upper(btrim(coalesce(p_profile->>'state', ''))), '');
  -- Sem a chave, o segmento não muda
  v_segment text := nullif(btrim(coalesce(p_profile->>'segment', '')), '');
begin
  if auth.uid() is null or p_clinic_id is null or not public.is_clinic_admin_of(p_clinic_id) then
    raise exception 'Só o administrador da empresa pode alterar os dados da empresa.';
  end if;

  if v_name is null then
    raise exception 'Informe o nome da empresa.';
  end if;
  if char_length(v_name) > 120 then
    raise exception 'O nome pode ter no máximo 120 caracteres.';
  end if;
  if char_length(coalesce(v_legal_name, '')) > 160 then
    raise exception 'A razão social pode ter no máximo 160 caracteres.';
  end if;

  if v_document is not null and char_length(v_document) not in (11, 14) then
    raise exception 'CNPJ ou CPF inválido.';
  end if;

  if v_phone is not null then
    if v_phone !~ '^\d{10,15}$' then
      raise exception 'Telefone inválido. Use DDD e número.';
    end if;
    -- Brasil sem o código do país: completa com 55
    if char_length(v_phone) in (10, 11) then
      v_phone := '55' || v_phone;
    end if;
  end if;

  if v_email is not null and (char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'E-mail inválido.';
  end if;

  if v_website is not null then
    if v_website !~* '^https?://' then
      v_website := 'https://' || v_website;
    end if;
    if char_length(v_website) > 200 or v_website ~ '\s' or v_website !~* '^https?://[^/]+\.[^/]+' then
      raise exception 'Site inválido.';
    end if;
  end if;

  if v_postal_code is not null and v_postal_code !~ '^\d{8}$' then
    raise exception 'CEP inválido. Use 8 números.';
  end if;

  if v_segment is not null and v_segment not in ('general', 'real_estate', 'vehicles', 'fashion') then
    raise exception 'Segmento inválido.';
  end if;

  if v_state is not null and v_state not in (
    'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB',
    'PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'
  ) then
    raise exception 'Estado (UF) inválido.';
  end if;

  if greatest(
    char_length(coalesce(v_street, '')),
    char_length(coalesce(v_complement, '')),
    char_length(coalesce(v_neighborhood, '')),
    char_length(coalesce(v_city, ''))
  ) > 120 or char_length(coalesce(v_street_number, '')) > 20 then
    raise exception 'Algum campo do endereço passou do tamanho máximo.';
  end if;

  update public.clinics
     set name = v_name,
         legal_name = v_legal_name,
         document = v_document,
         phone = v_phone,
         email = v_email,
         website = v_website,
         postal_code = v_postal_code,
         street = v_street,
         street_number = v_street_number,
         complement = v_complement,
         neighborhood = v_neighborhood,
         city = v_city,
         state = v_state,
         segment = coalesce(v_segment, segment),
         updated_at = now()
   where id = p_clinic_id
  returning * into v_row;

  if not found then
    raise exception 'Empresa não encontrada.';
  end if;

  return v_row;
end;
$$;

revoke execute on function public.clinic_update_profile(uuid, jsonb) from public, anon;
grant execute on function public.clinic_update_profile(uuid, jsonb) to authenticated;

commit;
