-- =============================================================================
-- Dados da empresa: CNPJ/CPF com dígito verificador
--
-- A clinic_update_profile (20261224000000) só conferia o tamanho (11 ou 14
-- números): uma chamada direta à API gravava "11111111111111" ou um CNPJ com
-- o dígito errado. A tela já fazia a conta (documentIsValid em
-- src/lib/companyProfile.ts); agora o servidor faz a mesma.
--
-- Documento já gravado não é mexido. Como a tela também valida, uma empresa
-- com documento inválido já precisava corrigir antes de salvar.
--
-- Ordem de deploy: qualquer uma (o front não muda).
-- =============================================================================

begin;

-- CPF (11) ou CNPJ (14) com os dois dígitos verificadores certos. Números
-- todos iguais ("111.111.111-11") são recusados, como na Receita.
create or replace function public.document_is_valid(p_document text)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  d text := regexp_replace(coalesce(p_document, ''), '[^0-9]', '', 'g');
  n int := char_length(d);
  w1 int[] := array[5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  w2 int[] := array[6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  s int;
  dv int;
begin
  if n not in (11, 14) or d = repeat(left(d, 1), n) then
    return false;
  end if;

  if n = 11 then
    for k in 0..1 loop
      s := 0;
      for i in 1..(9 + k) loop
        s := s + substr(d, i, 1)::int * (11 + k - i);
      end loop;
      dv := (s * 10) % 11;
      if dv = 10 then
        dv := 0;
      end if;
      if dv <> substr(d, 10 + k, 1)::int then
        return false;
      end if;
    end loop;
    return true;
  end if;

  for k in 0..1 loop
    s := 0;
    for i in 1..(12 + k) loop
      s := s + substr(d, i, 1)::int * (case when k = 0 then w1[i] else w2[i] end);
    end loop;
    dv := s % 11;
    dv := case when dv < 2 then 0 else 11 - dv end;
    if dv <> substr(d, 13 + k, 1)::int then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

revoke execute on function public.document_is_valid(text) from public, anon;
grant execute on function public.document_is_valid(text) to authenticated, service_role;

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

  -- Mesma conta de documentIsValid em src/lib/companyProfile.ts
  if v_document is not null and not public.document_is_valid(v_document) then
    raise exception 'CNPJ ou CPF inválido. Confira os números.';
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
