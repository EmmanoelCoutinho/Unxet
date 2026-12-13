-- =============================================================================
-- Financeiro: nota fiscal de serviço (NFS-e) automática pelo Asaas
--
-- Quando o pagamento de uma cobrança do painel é confirmado, o webhook pede ao
-- Asaas a NFS-e daquela cobrança (POST /v3/invoices, ligada ao pagamento). O
-- Asaas manda para o Portal Nacional (caminho do MEI) e avisa pelos eventos
-- INVOICE_*: a nota só vale como emitida em INVOICE_AUTHORIZED.
--
-- 1. billing_fiscal_settings: uma linha só, com o serviço da nota (código do
--    Portal Nacional, ex.: "1.03"), descrição, observações e alíquotas. Com
--    enabled = false nada sai sozinho (a nota pode ser pedida pelo painel).
-- 2. billing_invoices: uma nota por cobrança. "requesting" marca o pedido em
--    andamento, para webhook repetido e clique duplo não pedirem duas notas.
-- 3. Funções do painel (platform_*) e das functions (billing_*).
-- 4. platform_billing_charges passa a trazer a nota de cada cobrança.
--
-- Os dados fiscais da empresa (CNPJ, regime) ficam na conta do Asaas, em
-- Notas fiscais > Configurações; aqui só o que vai em cada nota.
--
-- Ordem de deploy: esta migration (depois da 20261231100000), as functions
-- billing-charge e asaas-webhook, o front.
-- =============================================================================

begin;

-- 1. Configuração ----------------------------------------------------------------

create table if not exists public.billing_fiscal_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  -- Código do serviço no Portal Nacional (lista da LC 116), ex.: "1.03"
  municipal_service_code text
    check (municipal_service_code is null or municipal_service_code ~ '^[0-9]{1,2}\.[0-9]{2}$'),
  municipal_service_name text
    check (municipal_service_name is null or char_length(municipal_service_name) <= 250),
  service_description text not null default 'Licença de uso do software Unxet (SaaS).'
    check (char_length(btrim(service_description)) between 1 and 2000),
  observations text not null default ''
    check (char_length(observations) <= 2000),
  -- Alíquota do ISS em %. MEI recolhe no DAS: o padrão é zero.
  iss numeric(5, 2) not null default 0 check (iss between 0 and 100),
  retain_iss boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

insert into public.billing_fiscal_settings (id) values (true)
on conflict (id) do nothing;

alter table public.billing_fiscal_settings enable row level security;
revoke all on table public.billing_fiscal_settings from anon, authenticated;

-- 2. Notas ------------------------------------------------------------------------

create table if not exists public.billing_invoices (
  id uuid primary key default gen_random_uuid(),
  charge_id uuid not null unique references public.billing_charges(id) on delete cascade,
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  environment text not null check (environment in ('sandbox', 'production')),
  provider_invoice_id text unique,
  status text not null default 'requesting'
    check (status in (
      'requesting', 'scheduled', 'synchronized', 'authorized', 'error',
      'processing_cancellation', 'canceled', 'cancellation_denied'
    )),
  status_description text,
  number text,
  pdf_url text,
  xml_url text,
  value numeric(10, 2),
  effective_date date,
  requested_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists billing_invoices_clinic_idx
  on public.billing_invoices (clinic_id);

alter table public.billing_invoices enable row level security;
revoke all on table public.billing_invoices from anon, authenticated;

-- 3a. Painel --------------------------------------------------------------------

create or replace function public.platform_billing_fiscal_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.platform_assert_admin();
  return (
    select jsonb_build_object(
      'enabled', f.enabled,
      'municipal_service_code', f.municipal_service_code,
      'municipal_service_name', f.municipal_service_name,
      'service_description', f.service_description,
      'observations', f.observations,
      'iss', f.iss,
      'retain_iss', f.retain_iss,
      'updated_at', f.updated_at
    )
    from public.billing_fiscal_settings f
    where f.id
  );
end;
$$;

revoke execute on function public.platform_billing_fiscal_settings() from public, anon;
grant execute on function public.platform_billing_fiscal_settings() to authenticated;

create or replace function public.platform_billing_set_fiscal_settings(
  p_enabled boolean,
  p_municipal_service_code text,
  p_municipal_service_name text,
  p_service_description text,
  p_observations text,
  p_iss numeric,
  p_retain_iss boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := nullif(btrim(coalesce(p_municipal_service_code, '')), '');
begin
  perform public.platform_assert_admin();

  if coalesce(p_enabled, false) and v_code is null then
    raise exception 'Informe o código do serviço para ligar a emissão automática';
  end if;

  if v_code is not null and v_code !~ '^[0-9]{1,2}\.[0-9]{2}$' then
    raise exception 'Código do serviço no formato 1.03';
  end if;

  if nullif(btrim(coalesce(p_service_description, '')), '') is null then
    raise exception 'Informe a descrição do serviço';
  end if;

  if coalesce(p_iss, 0) < 0 or coalesce(p_iss, 0) > 100 then
    raise exception 'Alíquota do ISS entre 0 e 100';
  end if;

  update public.billing_fiscal_settings
  set enabled = coalesce(p_enabled, false),
      municipal_service_code = v_code,
      municipal_service_name = nullif(btrim(coalesce(p_municipal_service_name, '')), ''),
      service_description = btrim(p_service_description),
      observations = coalesce(btrim(p_observations), ''),
      iss = coalesce(p_iss, 0),
      retain_iss = coalesce(p_retain_iss, false),
      updated_at = now(),
      updated_by = auth.uid()
  where id;
end;
$$;

revoke execute on function public.platform_billing_set_fiscal_settings(boolean, text, text, text, text, numeric, boolean) from public, anon;
grant execute on function public.platform_billing_set_fiscal_settings(boolean, text, text, text, text, numeric, boolean) to authenticated;

-- 3b. Functions (service role) -------------------------------------------------

-- Reserva o pedido da nota de uma cobrança paga. Devolve o que a function
-- precisa para montar a nota, ou proceed = false com o motivo.
-- p_manual: pedido pelo painel (vale mesmo com a emissão automática desligada).
create or replace function public.billing_invoice_claim(p_charge_id uuid, p_manual boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings public.billing_fiscal_settings;
  v_charge public.billing_charges;
  v_invoice public.billing_invoices;
begin
  select * into v_settings from public.billing_fiscal_settings where id;

  if not coalesce(p_manual, false) and not coalesce(v_settings.enabled, false) then
    return jsonb_build_object('proceed', false, 'reason', 'emissão automática desligada');
  end if;

  if v_settings.municipal_service_code is null then
    return jsonb_build_object('proceed', false, 'reason', 'Configure o código do serviço da nota no Financeiro');
  end if;

  select * into v_charge from public.billing_charges where id = p_charge_id for update;
  if not found then
    return jsonb_build_object('proceed', false, 'reason', 'Cobrança não encontrada');
  end if;
  if v_charge.status <> 'paid' then
    return jsonb_build_object('proceed', false, 'reason', 'Só cobrança paga recebe nota');
  end if;

  select * into v_invoice from public.billing_invoices where charge_id = p_charge_id for update;

  if found then
    -- Pedido em andamento há pouco, ou nota que não deu erro: não pede outra
    if v_invoice.status = 'requesting' and v_invoice.requested_at > now() - interval '10 minutes' then
      return jsonb_build_object('proceed', false, 'reason', 'A nota já está sendo pedida');
    end if;
    if v_invoice.status not in ('requesting', 'error', 'canceled') then
      return jsonb_build_object('proceed', false, 'reason', 'Esta cobrança já tem nota');
    end if;
    update public.billing_invoices
    set status = 'requesting', status_description = null, provider_invoice_id = null,
        number = null, pdf_url = null, xml_url = null,
        requested_at = now(), updated_at = now()
    where id = v_invoice.id
    returning * into v_invoice;
  else
    insert into public.billing_invoices (charge_id, clinic_id, environment)
    values (v_charge.id, v_charge.clinic_id, v_charge.environment)
    returning * into v_invoice;
  end if;

  return jsonb_build_object(
    'proceed', true,
    'invoice_id', v_invoice.id,
    'environment', v_charge.environment,
    'provider_charge_id', v_charge.provider_charge_id,
    'amount', v_charge.amount,
    'description', v_charge.description,
    'settings', jsonb_build_object(
      'municipal_service_code', v_settings.municipal_service_code,
      'municipal_service_name', v_settings.municipal_service_name,
      'service_description', v_settings.service_description,
      'observations', v_settings.observations,
      'iss', v_settings.iss,
      'retain_iss', v_settings.retain_iss
    )
  );
end;
$$;

revoke execute on function public.billing_invoice_claim(uuid, boolean) from public, anon, authenticated;
grant execute on function public.billing_invoice_claim(uuid, boolean) to service_role;

-- Resultado do pedido (id do Asaas e situação) ou o erro
create or replace function public.billing_invoice_requested(
  p_invoice_id uuid,
  p_provider_invoice_id text,
  p_status text,
  p_status_description text,
  p_value numeric,
  p_effective_date date
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.billing_invoices
  set provider_invoice_id = coalesce(p_provider_invoice_id, provider_invoice_id),
      status = p_status,
      status_description = p_status_description,
      value = coalesce(p_value, value),
      effective_date = coalesce(p_effective_date, effective_date),
      updated_at = now()
  where id = p_invoice_id;
end;
$$;

revoke execute on function public.billing_invoice_requested(uuid, text, text, text, numeric, date) from public, anon, authenticated;
grant execute on function public.billing_invoice_requested(uuid, text, text, text, numeric, date) to service_role;

-- Aviso INVOICE_* do Asaas
create or replace function public.billing_invoice_event(
  p_provider_invoice_id text,
  p_status text,
  p_status_description text,
  p_number text,
  p_pdf_url text,
  p_xml_url text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invoice public.billing_invoices;
begin
  select * into v_invoice from public.billing_invoices
  where provider_invoice_id = p_provider_invoice_id
  for update;

  if not found then
    return 'ignored: nota não foi pedida pelo painel';
  end if;

  -- Autorizada não volta para agendada/enviada (avisos fora de ordem)
  if v_invoice.status = 'authorized' and p_status in ('scheduled', 'synchronized') then
    return 'ignored: já autorizada';
  end if;

  update public.billing_invoices
  set status = p_status,
      status_description = p_status_description,
      number = coalesce(p_number, number),
      pdf_url = coalesce(p_pdf_url, pdf_url),
      xml_url = coalesce(p_xml_url, xml_url),
      updated_at = now()
  where id = v_invoice.id;

  return 'invoice ' || p_status;
end;
$$;

revoke execute on function public.billing_invoice_event(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.billing_invoice_event(text, text, text, text, text, text) to service_role;

-- 4. Lista de cobranças com a nota ---------------------------------------------

create or replace function public.platform_billing_charges(
  p_from date default null,
  p_to date default null,
  p_clinic_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := public.subscription_today();
  v_result jsonb;
begin
  perform public.platform_assert_admin();

  select coalesce(jsonb_agg(row_data order by created_at desc), '[]'::jsonb)
  into v_result
  from (
    select
      ch.created_at,
      jsonb_build_object(
        'id', ch.id,
        'clinic_id', ch.clinic_id,
        'clinic_name', c.name,
        'environment', ch.environment,
        'provider_charge_id', ch.provider_charge_id,
        'billing_type', ch.billing_type,
        'amount', ch.amount,
        'net_amount', ch.net_amount,
        'due_date', ch.due_date,
        'description', ch.description,
        'periods', ch.periods,
        'status', case
          when ch.status = 'pending' and ch.due_date < v_today then 'overdue'
          else ch.status
        end,
        'provider_status', ch.provider_status,
        'invoice_url', ch.invoice_url,
        'bank_slip_url', ch.bank_slip_url,
        'paid_at', ch.paid_at,
        'payment_method', ch.payment_method,
        'created_at', ch.created_at,
        'canceled_at', ch.canceled_at,
        'fiscal_invoice', case when inv.id is null then null else jsonb_build_object(
          'id', inv.id,
          'status', inv.status,
          'status_description', inv.status_description,
          'number', inv.number,
          'pdf_url', inv.pdf_url,
          'xml_url', inv.xml_url,
          'updated_at', inv.updated_at
        ) end
      ) as row_data
    from public.billing_charges ch
    join public.clinics c on c.id = ch.clinic_id
    left join public.billing_invoices inv on inv.charge_id = ch.id
    where (p_clinic_id is null or ch.clinic_id = p_clinic_id)
      and (p_from is null or ch.due_date >= p_from)
      and (p_to is null or ch.due_date <= p_to)
  ) t;

  return jsonb_build_object('today', v_today, 'charges', v_result);
end;
$$;

revoke execute on function public.platform_billing_charges(date, date, uuid) from public, anon;
grant execute on function public.platform_billing_charges(date, date, uuid) to authenticated;

commit;
