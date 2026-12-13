-- =============================================================================
-- Financeiro autônomo: preços, implantação x mensalidade e cobrança automática
--
-- 1. subscription_plans ganha preço mensal e anual. O valor combinado na
--    assinatura da empresa (clinic_subscriptions.price) continua valendo no
--    lugar do preço do plano, no ciclo dela.
-- 2. billing_settings (linha única): cobrança automática ligada ou não, com
--    quantos dias de antecedência, e o valor padrão da implantação.
-- 3. Dois tipos de cobrança e de pagamento:
--    - implementation (implantação): paga uma vez, não mexe no vencimento;
--    - subscription (mensalidade): mensal ou anual. O vencimento avança 1 mês
--      ou 1 ano a partir do vencimento atual (pagou atrasado não ganha dias).
--      Pagar anual uma empresa mensal muda a assinatura para anual.
-- 4. Cobrança automática: todo dia o pg_cron chama a function
--    billing-auto-charge, que gera a mensalidade de quem vence nos próximos
--    N dias (uma por vencimento; cancelada pelo painel não volta).
-- 5. Aba Pagamentos: lista de todas as empresas (platform_billing_payments).
--
-- Ordem de deploy: esta migration, depois as functions billing-charge,
-- asaas-webhook e billing-auto-charge, depois o front. O front antigo segue
-- funcionando: platform_register_payment aceita os mesmos parâmetros.
-- =============================================================================

begin;

-- 1. Preço dos planos ----------------------------------------------------------

alter table public.subscription_plans
  add column if not exists price_monthly numeric(10, 2)
    check (price_monthly is null or price_monthly >= 0),
  add column if not exists price_annual numeric(10, 2)
    check (price_annual is null or price_annual >= 0);

-- Preços da landing (25/11). Anual e Empresarial ficam para o painel.
update public.subscription_plans set price_monthly = 227.70
  where code = 'essencial' and price_monthly is null;
update public.subscription_plans set price_monthly = 349.90
  where code = 'profissional' and price_monthly is null;

-- 2. Configurações -------------------------------------------------------------

create table if not exists public.billing_settings (
  id boolean primary key default true check (id),
  auto_charge_enabled boolean not null default false,
  -- Quantos dias antes do vencimento a mensalidade é gerada
  auto_charge_days_before integer not null default 7
    check (auto_charge_days_before between 1 and 30),
  implementation_fee numeric(10, 2)
    check (implementation_fee is null or implementation_fee >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

insert into public.billing_settings (id) values (true) on conflict (id) do nothing;

alter table public.billing_settings enable row level security;
revoke all on table public.billing_settings from anon, authenticated;

-- 3. Tipo nas cobranças e nos pagamentos ---------------------------------------

alter table public.billing_charges
  add column if not exists kind text not null default 'subscription'
    check (kind in ('subscription', 'implementation')),
  add column if not exists billing_cycle text
    check (billing_cycle is null or billing_cycle in ('monthly', 'annual')),
  -- Vencimento da assinatura que esta mensalidade paga (evita cobrar duas vezes)
  add column if not exists period_start date,
  add column if not exists automatic boolean not null default false;

-- Cobranças antigas (fase 1) eram todas mensalidade
update public.billing_charges ch
set billing_cycle = coalesce(s.billing_cycle, 'monthly')
from public.clinic_subscriptions s
where s.clinic_id = ch.clinic_id and ch.billing_cycle is null;
update public.billing_charges set billing_cycle = 'monthly'
  where billing_cycle is null and kind = 'subscription';

alter table public.billing_charges drop constraint if exists billing_charges_kind_cycle_check;
alter table public.billing_charges add constraint billing_charges_kind_cycle_check
  check (kind = 'implementation' or billing_cycle is not null);

-- Uma mensalidade viva por vencimento (a automática e a do painel não somam)
create unique index if not exists billing_charges_one_per_period
  on public.billing_charges (clinic_id, period_start)
  where kind = 'subscription' and period_start is not null and status <> 'canceled';

alter table public.subscription_payments
  add column if not exists kind text not null default 'subscription'
    check (kind in ('subscription', 'implementation'));

-- Implantação não cobre período
alter table public.subscription_payments
  alter column billing_cycle drop not null,
  alter column period_start drop not null,
  alter column period_end drop not null;

alter table public.subscription_payments drop constraint if exists subscription_payments_kind_period_check;
alter table public.subscription_payments add constraint subscription_payments_kind_period_check
  check (
    kind = 'implementation'
    or (billing_cycle is not null and period_start is not null and period_end is not null)
  );

-- 4. Preço que vale para a empresa ---------------------------------------------

-- O combinado na assinatura (no ciclo dela) ou o preço do plano no ciclo pedido
create or replace function public.billing_effective_price(p_clinic_id uuid, p_cycle text)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select case
    when s.price is not null and s.billing_cycle = p_cycle then s.price
    when p_cycle = 'annual' then p.price_annual
    else p.price_monthly
  end
  from public.clinic_subscriptions s
  left join public.subscription_plans p on p.code = s.plan_code
  where s.clinic_id = p_clinic_id;
$$;

revoke execute on function public.billing_effective_price(uuid, text) from public, anon, authenticated;
grant execute on function public.billing_effective_price(uuid, text) to service_role;

-- 5. Lançar pagamento ----------------------------------------------------------

drop function if exists public.subscription_record_payment(uuid, date, numeric, text, integer, text, date, uuid);

create or replace function public.subscription_record_payment(
  p_clinic_id uuid,
  p_paid_at date,
  p_amount numeric,
  p_method text,
  p_kind text default 'subscription',
  p_billing_cycle text default null,
  p_notes text default null,
  p_period_start date default null,
  p_created_by uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub public.clinic_subscriptions;
  v_kind text := coalesce(p_kind, 'subscription');
  v_cycle text;
  v_start date;
  v_end date;
  v_payment_id uuid;
begin
  if p_paid_at is null then
    raise exception 'Informe a data do pagamento';
  end if;

  if p_amount is null or p_amount < 0 then
    raise exception 'Informe o valor pago';
  end if;

  if v_kind not in ('subscription', 'implementation') then
    raise exception 'Tipo de pagamento inválido';
  end if;

  select * into v_sub
  from public.clinic_subscriptions s
  where s.clinic_id = p_clinic_id
  for update;

  if not found then
    raise exception 'Empresa sem assinatura';
  end if;

  if v_kind = 'implementation' then
    insert into public.subscription_payments (
      clinic_id, kind, paid_at, amount, method, notes, created_by
    )
    values (
      p_clinic_id, 'implementation', p_paid_at, p_amount, p_method,
      nullif(btrim(p_notes), ''), p_created_by
    )
    returning id into v_payment_id;

    return jsonb_build_object('payment_id', v_payment_id);
  end if;

  v_cycle := coalesce(p_billing_cycle, v_sub.billing_cycle);
  if v_cycle not in ('monthly', 'annual') then
    raise exception 'Escolha mensal ou anual';
  end if;

  -- Conta do vencimento, não do dia em que pagou: quem paga atrasado não
  -- ganha os dias de atraso
  v_start := coalesce(p_period_start, v_sub.current_period_end, p_paid_at);
  v_end := (
    v_start + case when v_cycle = 'annual' then interval '1 year' else interval '1 month' end
  )::date;

  insert into public.subscription_payments (
    clinic_id, kind, paid_at, amount, method, billing_cycle, periods,
    period_start, period_end, notes, created_by
  )
  values (
    p_clinic_id, 'subscription', p_paid_at, p_amount, p_method, v_cycle, 1,
    v_start, v_end, nullif(btrim(p_notes), ''), p_created_by
  )
  returning id into v_payment_id;

  update public.clinic_subscriptions
  set
    current_period_end = v_end,
    -- Pagou anual: a próxima cobrança já sai anual
    billing_cycle = v_cycle,
    -- Pagou: teste vira assinatura
    status = case when status = 'trial' then 'active' else status end,
    updated_at = now(),
    updated_by = p_created_by
  where clinic_id = p_clinic_id;

  perform public.subscription_refresh_status(p_clinic_id);

  return jsonb_build_object(
    'payment_id', v_payment_id,
    'period_start', v_start,
    'period_end', v_end
  );
end;
$$;

revoke execute on function public.subscription_record_payment(uuid, date, numeric, text, text, text, text, date, uuid)
  from public, anon, authenticated;
grant execute on function public.subscription_record_payment(uuid, date, numeric, text, text, text, text, date, uuid)
  to service_role;

-- Painel: mesmo lançamento, com checagem de admin. p_periods fica só para o
-- front antigo (mais de 1 lança um pagamento por período, o valor no primeiro).
drop function if exists public.platform_register_payment(uuid, date, numeric, text, integer, text, date);

create or replace function public.platform_register_payment(
  p_clinic_id uuid,
  p_paid_at date,
  p_amount numeric,
  p_method text,
  p_periods integer default 1,
  p_notes text default null,
  p_period_start date default null,
  p_kind text default 'subscription',
  p_billing_cycle text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_count integer := least(greatest(coalesce(p_periods, 1), 1), 36);
  v_start date := p_period_start;
  i integer;
begin
  perform public.platform_assert_admin();

  if p_paid_at is null then
    raise exception 'Informe a data do pagamento';
  end if;

  if p_paid_at > public.subscription_today() then
    raise exception 'A data do pagamento não pode ser no futuro';
  end if;

  if coalesce(p_kind, 'subscription') = 'implementation' then
    v_count := 1;
  end if;

  for i in 1..v_count loop
    v_result := public.subscription_record_payment(
      p_clinic_id, p_paid_at,
      case when i = 1 then p_amount else 0 end,
      p_method, p_kind, p_billing_cycle, p_notes, v_start, auth.uid()
    );
    v_start := (v_result ->> 'period_end')::date;
  end loop;

  return v_result;
end;
$$;

revoke execute on function public.platform_register_payment(uuid, date, numeric, text, integer, text, date, text, text) from public, anon;
grant execute on function public.platform_register_payment(uuid, date, numeric, text, integer, text, date, text, text) to authenticated;

-- Excluir pagamento: implantação não mexe no vencimento
create or replace function public.platform_delete_payment(p_payment_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.subscription_payments;
begin
  perform public.platform_assert_admin();

  select * into v_payment
  from public.subscription_payments p
  where p.id = p_payment_id;

  if not found then
    raise exception 'Pagamento não encontrado';
  end if;

  if v_payment.kind = 'subscription' then
    -- Desfaz o avanço do vencimento quando é o pagamento mais recente
    update public.clinic_subscriptions
    set
      current_period_end = v_payment.period_start,
      updated_at = now(),
      updated_by = auth.uid()
    where clinic_id = v_payment.clinic_id
      and current_period_end = v_payment.period_end;
  end if;

  delete from public.subscription_payments where id = p_payment_id;

  perform public.subscription_refresh_status(v_payment.clinic_id);
end;
$$;

revoke execute on function public.platform_delete_payment(uuid) from public, anon;
grant execute on function public.platform_delete_payment(uuid) to authenticated;

-- Baixa pelo Asaas: o tipo e o ciclo vêm da cobrança
create or replace function public.billing_mark_paid(
  p_provider_charge_id text,
  p_paid_at date,
  p_amount numeric,
  p_net_amount numeric,
  p_method text,
  p_provider_status text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_charge public.billing_charges;
  v_payment jsonb;
  v_method text;
  v_paid_at date := coalesce(p_paid_at, public.subscription_today());
begin
  select * into v_charge
  from public.billing_charges ch
  where ch.provider = 'asaas' and ch.provider_charge_id = p_provider_charge_id
  for update;

  if not found then
    return 'ignored: cobrança não foi gerada pelo painel';
  end if;

  if v_charge.payment_id is not null then
    -- CONFIRMED e depois RECEIVED (cartão), ou aviso repetido
    update public.billing_charges
    set net_amount = coalesce(p_net_amount, net_amount),
        provider_status = coalesce(p_provider_status, provider_status),
        updated_at = now()
    where id = v_charge.id;
    return 'already_paid';
  end if;

  v_method := case
    when p_method in ('pix', 'boleto', 'credit_card', 'debit_card', 'bank_transfer', 'cash', 'other')
      then p_method
    else 'other'
  end;

  v_payment := public.subscription_record_payment(
    v_charge.clinic_id,
    v_paid_at,
    coalesce(p_amount, v_charge.amount),
    v_method,
    v_charge.kind,
    v_charge.billing_cycle,
    'Asaas ' || v_charge.provider_charge_id,
    null,
    v_charge.created_by
  );

  update public.billing_charges
  set status = 'paid',
      paid_at = v_paid_at,
      payment_method = v_method,
      net_amount = p_net_amount,
      provider_status = p_provider_status,
      payment_id = (v_payment ->> 'payment_id')::uuid,
      updated_at = now()
  where id = v_charge.id;

  return 'paid';
end;
$$;

revoke execute on function public.billing_mark_paid(text, date, numeric, numeric, text, text) from public, anon, authenticated;
grant execute on function public.billing_mark_paid(text, date, numeric, numeric, text, text) to service_role;

-- 6. Funções do painel ---------------------------------------------------------

-- Configurações e preços dos planos
create or replace function public.platform_billing_settings()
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
      'auto_charge_enabled', s.auto_charge_enabled,
      'auto_charge_days_before', s.auto_charge_days_before,
      'implementation_fee', s.implementation_fee,
      'updated_at', s.updated_at,
      'plans', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'code', p.code,
          'name', p.name,
          'price_monthly', p.price_monthly,
          'price_annual', p.price_annual
        ) order by p.position), '[]'::jsonb)
        from public.subscription_plans p
      )
    )
    from public.billing_settings s
    where s.id
  );
end;
$$;

revoke execute on function public.platform_billing_settings() from public, anon;
grant execute on function public.platform_billing_settings() to authenticated;

-- p_plans: [{ "code": "essencial", "price_monthly": 227.7, "price_annual": null }]
create or replace function public.platform_billing_set_settings(
  p_auto_charge_enabled boolean,
  p_auto_charge_days_before integer,
  p_implementation_fee numeric,
  p_plans jsonb default '[]'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan jsonb;
  v_monthly numeric;
  v_annual numeric;
begin
  perform public.platform_assert_admin();

  if p_auto_charge_days_before is null or p_auto_charge_days_before not between 1 and 30 then
    raise exception 'A antecedência deve ficar entre 1 e 30 dias';
  end if;

  if p_implementation_fee is not null and p_implementation_fee < 0 then
    raise exception 'Valor da implantação inválido';
  end if;

  for v_plan in select * from jsonb_array_elements(coalesce(p_plans, '[]'::jsonb)) loop
    v_monthly := nullif(v_plan ->> 'price_monthly', '')::numeric;
    v_annual := nullif(v_plan ->> 'price_annual', '')::numeric;
    if (v_monthly is not null and v_monthly < 0) or (v_annual is not null and v_annual < 0) then
      raise exception 'Preço inválido';
    end if;
    update public.subscription_plans
    set price_monthly = round(v_monthly, 2), price_annual = round(v_annual, 2)
    where code = v_plan ->> 'code';
  end loop;

  update public.billing_settings
  set auto_charge_enabled = coalesce(p_auto_charge_enabled, false),
      auto_charge_days_before = p_auto_charge_days_before,
      implementation_fee = round(p_implementation_fee, 2),
      updated_at = now(),
      updated_by = auth.uid()
  where id;
end;
$$;

revoke execute on function public.platform_billing_set_settings(boolean, integer, numeric, jsonb) from public, anon;
grant execute on function public.platform_billing_set_settings(boolean, integer, numeric, jsonb) to authenticated;

-- Modais "Nova cobrança" e "Registrar pagamento": dados da empresa e os
-- valores já calculados para mensal, anual e implantação
create or replace function public.platform_billing_customer(p_clinic_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  perform public.platform_assert_admin();

  select jsonb_build_object(
    'clinic_id', c.id,
    'clinic_name', c.name,
    'name', coalesce(bc.name, nullif(btrim(c.legal_name), ''), c.name),
    'document', coalesce(bc.document, c.document),
    'email', coalesce(bc.email, c.email),
    'phone', coalesce(bc.phone, c.phone),
    'plan_name', p.name,
    'price', s.price,
    'price_monthly', public.billing_effective_price(c.id, 'monthly'),
    'price_annual', public.billing_effective_price(c.id, 'annual'),
    'implementation_fee', (select implementation_fee from public.billing_settings where id),
    'billing_cycle', s.billing_cycle,
    'current_period_end', s.current_period_end
  )
  into v_result
  from public.clinics c
  left join public.billing_customers bc on bc.clinic_id = c.id
  left join public.clinic_subscriptions s on s.clinic_id = c.id
  left join public.subscription_plans p on p.code = s.plan_code
  where c.id = p_clinic_id;

  if v_result is null then
    raise exception 'Empresa não encontrada';
  end if;

  return v_result;
end;
$$;

revoke execute on function public.platform_billing_customer(uuid) from public, anon;
grant execute on function public.platform_billing_customer(uuid) to authenticated;

-- Lista de cobranças, agora com tipo, ciclo e se foi automática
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
        'kind', ch.kind,
        'billing_cycle', ch.billing_cycle,
        'automatic', ch.automatic,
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

-- Aba Pagamentos: todos os pagamentos do período (manual e Asaas)
create or replace function public.platform_billing_payments(
  p_from date,
  p_to date,
  p_clinic_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.platform_assert_admin();

  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Período inválido';
  end if;

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id,
      'clinic_id', p.clinic_id,
      'clinic_name', c.name,
      'kind', p.kind,
      'paid_at', p.paid_at,
      'amount', p.amount,
      'net_amount', ch.net_amount,
      'method', p.method,
      'billing_cycle', p.billing_cycle,
      'periods', p.periods,
      'period_start', p.period_start,
      'period_end', p.period_end,
      'notes', p.notes,
      'automatic', ch.id is not null,
      'created_at', p.created_at
    ) order by p.paid_at desc, p.created_at desc), '[]'::jsonb)
    from public.subscription_payments p
    join public.clinics c on c.id = p.clinic_id
    left join public.billing_charges ch on ch.payment_id = p.id
    where p.paid_at between p_from and p_to
      and (p_clinic_id is null or p.clinic_id = p_clinic_id)
  );
end;
$$;

revoke execute on function public.platform_billing_payments(date, date, uuid) from public, anon;
grant execute on function public.platform_billing_payments(date, date, uuid) to authenticated;

-- Relatório: recebido separado em implantação e mensalidade
create or replace function public.platform_billing_report(p_from date, p_to date)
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

  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Período inválido';
  end if;

  with
  payments as (
    select
      p.id, p.clinic_id, p.kind, p.paid_at, p.amount, p.method, p.billing_cycle,
      p.periods, p.period_start, p.period_end, p.created_at,
      c.name as clinic_name, ch.net_amount, ch.id as charge_id
    from public.subscription_payments p
    join public.clinics c on c.id = p.clinic_id
    left join public.billing_charges ch on ch.payment_id = p.id
    where p.paid_at between p_from and p_to
  ),
  open_charges as (
    select
      ch.amount,
      (ch.status = 'overdue' or ch.due_date < v_today) as is_overdue
    from public.billing_charges ch
    where ch.status in ('pending', 'overdue')
  ),
  -- Receita mensal recorrente: assinaturas pagantes pelo preço que vale para
  -- elas (combinado ou do plano), anual dividido por 12
  mrr as (
    select
      coalesce(sum(
        case when s.billing_cycle = 'annual' then v.price / 12 else v.price end
      ), 0) as value,
      count(*) as paying
    from public.clinic_subscriptions s
    cross join lateral (
      select public.billing_effective_price(s.clinic_id, s.billing_cycle) as price
    ) v
    where s.status in ('active', 'past_due')
      and coalesce(v.price, 0) > 0
  )
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'today', v_today,
    'received', (select coalesce(sum(amount), 0) from payments),
    'received_count', (select count(*) from payments),
    'received_subscription', (select coalesce(sum(amount), 0) from payments where kind = 'subscription'),
    'received_implementation', (select coalesce(sum(amount), 0) from payments where kind = 'implementation'),
    'fees', (
      select coalesce(sum(amount - net_amount), 0)
      from payments where net_amount is not null
    ),
    'open_amount', (select coalesce(sum(amount), 0) from open_charges where not is_overdue),
    'open_count', (select count(*) from open_charges where not is_overdue),
    'overdue_amount', (select coalesce(sum(amount), 0) from open_charges where is_overdue),
    'overdue_count', (select count(*) from open_charges where is_overdue),
    'mrr', (select round(value, 2) from mrr),
    'paying_clinics', (select paying from mrr),
    'by_month', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'month', month, 'amount', amount, 'count', cnt,
        'subscription', subscription, 'implementation', implementation
      ) order by month), '[]'::jsonb)
      from (
        select
          to_char(paid_at, 'YYYY-MM') as month,
          sum(amount) as amount,
          count(*) as cnt,
          coalesce(sum(amount) filter (where kind = 'subscription'), 0) as subscription,
          coalesce(sum(amount) filter (where kind = 'implementation'), 0) as implementation
        from payments group by 1
      ) m
    ),
    'by_method', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'method', method, 'amount', amount, 'count', cnt
      ) order by amount desc), '[]'::jsonb)
      from (
        select method, sum(amount) as amount, count(*) as cnt
        from payments group by 1
      ) m
    ),
    'payments', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', id,
        'clinic_id', clinic_id,
        'clinic_name', clinic_name,
        'kind', kind,
        'paid_at', paid_at,
        'amount', amount,
        'net_amount', net_amount,
        'method', method,
        'billing_cycle', billing_cycle,
        'periods', periods,
        'period_start', period_start,
        'period_end', period_end,
        'automatic', charge_id is not null
      ) order by paid_at desc, created_at desc), '[]'::jsonb)
      from payments
    )
  )
  into v_result;

  return v_result;
end;
$$;

revoke execute on function public.platform_billing_report(date, date) from public, anon;
grant execute on function public.platform_billing_report(date, date) to authenticated;

-- 7. Cobrança automática -------------------------------------------------------

-- Empresas que entram na cobrança automática agora: assinatura ativa, em
-- atraso ou suspensa por atraso (teste, cancelada e suspensão manual ficam
-- de fora), vencendo nos próximos N dias e sem mensalidade gerada para este
-- vencimento (nem cancelada: quem cancelou pelo painel decidiu).
-- Quem não tem CPF/CNPJ válido ou preço vem com "missing" e não é cobrado.
create or replace function public.billing_auto_charge_candidates(p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := public.subscription_today();
  v_days integer;
begin
  select auto_charge_days_before into v_days from public.billing_settings where id;

  return (
    select coalesce(jsonb_agg(row_data), '[]'::jsonb)
    from (
      select jsonb_build_object(
        'clinic_id', c.id,
        'clinic_name', c.name,
        'billing_cycle', s.billing_cycle,
        'period_start', s.current_period_end,
        -- Já vencida: o Asaas não aceita vencimento no passado
        'due_date', greatest(s.current_period_end, v_today),
        'amount', v.price,
        'customer', jsonb_build_object(
          'name', coalesce(bc.name, nullif(btrim(c.legal_name), ''), c.name),
          'document', coalesce(bc.document, c.document),
          'email', coalesce(bc.email, c.email),
          'phone', coalesce(bc.phone, c.phone)
        ),
        'missing', case
          when coalesce(bc.document, c.document) is null
            or not public.document_is_valid(coalesce(bc.document, c.document)) then 'document'
          when coalesce(v.price, 0) < 5 then 'price'
          else null
        end
      ) as row_data
      from public.clinic_subscriptions s
      join public.clinics c on c.id = s.clinic_id
      left join public.billing_customers bc on bc.clinic_id = c.id
      cross join lateral (
        select public.billing_effective_price(s.clinic_id, s.billing_cycle) as price
      ) v
      where s.current_period_end is not null
        and s.current_period_end <= v_today + coalesce(v_days, 7)
        and (
          s.status in ('active', 'past_due')
          or (s.status = 'suspended' and s.blocked_reason = 'overdue')
        )
        and not exists (
          select 1 from public.billing_charges ch
          where ch.clinic_id = s.clinic_id
            and ch.kind = 'subscription'
            and ch.period_start = s.current_period_end
        )
      order by s.current_period_end, c.name
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) t
  );
end;
$$;

revoke execute on function public.billing_auto_charge_candidates(integer) from public, anon, authenticated;
grant execute on function public.billing_auto_charge_candidates(integer) to service_role;

-- Painel: quem ficaria sem cobrança automática por falta de dados
create or replace function public.platform_billing_auto_pending()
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
      'enabled', (select auto_charge_enabled from public.billing_settings where id),
      'days_before', (select auto_charge_days_before from public.billing_settings where id),
      'missing', coalesce((
        select jsonb_agg(jsonb_build_object(
          'clinic_id', x ->> 'clinic_id',
          'clinic_name', x ->> 'clinic_name',
          'period_start', x ->> 'period_start',
          'missing', x ->> 'missing'
        ))
        from jsonb_array_elements(public.billing_auto_charge_candidates(200)) x
        where x ->> 'missing' is not null
      ), '[]'::jsonb)
    )
  );
end;
$$;

revoke execute on function public.platform_billing_auto_pending() from public, anon;
grant execute on function public.platform_billing_auto_pending() to authenticated;

-- Chamada barata do cron: há alguém para cobrar hoje?
create or replace function public.billing_auto_charge_due()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select auto_charge_enabled from public.billing_settings where id), false)
    and exists (
      select 1
      from jsonb_array_elements(public.billing_auto_charge_candidates(200)) x
      where x ->> 'missing' is null
    );
$$;

revoke execute on function public.billing_auto_charge_due() from public, anon, authenticated;
grant execute on function public.billing_auto_charge_due() to service_role;

commit;

-- -----------------------------------------------------------------------------
-- Agendamento: todo dia às 9h de Brasília (12h UTC). Reagendar com o mesmo
-- nome substitui o job.
-- -----------------------------------------------------------------------------
create extension if not exists pg_cron;

select cron.schedule(
  'billing-auto-charge',
  '0 12 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/billing-auto-charge',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'internal_bot_secret')
    ),
    body := '{}'::jsonb
  )
  where public.billing_auto_charge_due();
  $$
);
