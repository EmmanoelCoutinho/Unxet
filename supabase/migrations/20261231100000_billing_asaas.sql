-- =============================================================================
-- Financeiro: cobranças pelo Asaas (boleto, Pix e cartão)
--
-- Até aqui a cobrança era toda manual: o painel lançava o pagamento
-- (platform_register_payment) e o vencimento andava. Agora o painel gera a
-- cobrança no Asaas, o cliente paga pelo link e o webhook dá a baixa sozinho,
-- pelo mesmo caminho do lançamento manual (vencimento avança, teste vira
-- assinatura, suspensão por atraso sai pela subscription_refresh_status).
--
-- 1. billing_customers: dados de cobrança da empresa e o id dela no Asaas.
-- 2. billing_charges: cada cobrança gerada (link, boleto, situação, taxa).
-- 3. billing_webhook_events: todo aviso recebido do Asaas. O id do evento é
--    único, então o mesmo aviso não dá baixa duas vezes.
-- 4. subscription_record_payment: o miolo de platform_register_payment, sem a
--    checagem de admin, para o webhook (service role) poder usar.
--    platform_register_payment não muda.
-- 5. Funções do painel (platform_*), todas com platform_assert_admin() (que
--    exige o código de duas etapas desde 20261221000000).
-- 6. Funções do webhook e da function billing-charge (billing_*), só para o
--    service role.
--
-- As tabelas não têm acesso direto pelo app: tudo passa pelas funções.
-- A chave do Asaas fica nos segredos das functions (ASAAS_API_KEY), nunca
-- no banco.
--
-- Ordem de deploy: esta migration, depois as functions billing-charge e
-- asaas-webhook, depois o front.
-- =============================================================================

begin;

-- 1. Dados de cobrança ---------------------------------------------------------

create table if not exists public.billing_customers (
  clinic_id uuid primary key references public.clinics(id) on delete cascade,
  provider text not null default 'asaas' check (provider in ('asaas')),
  -- O mesmo cliente tem ids diferentes no sandbox e na produção do Asaas
  environment text not null default 'sandbox'
    check (environment in ('sandbox', 'production')),
  provider_customer_id text,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  document text not null check (public.document_is_valid(document)),
  email text check (email is null or email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.billing_customers enable row level security;
revoke all on table public.billing_customers from anon, authenticated;

-- 2. Cobranças -----------------------------------------------------------------

create table if not exists public.billing_charges (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  provider text not null default 'asaas' check (provider in ('asaas')),
  environment text not null check (environment in ('sandbox', 'production')),
  provider_charge_id text not null,
  -- UNDEFINED: o cliente escolhe boleto, Pix ou cartão na página da fatura
  billing_type text not null
    check (billing_type in ('UNDEFINED', 'BOLETO', 'PIX', 'CREDIT_CARD')),
  amount numeric(10, 2) not null check (amount > 0),
  -- Valor que cai na conta, depois da taxa do Asaas (vem no aviso de pagamento)
  net_amount numeric(10, 2),
  due_date date not null,
  description text,
  -- Quantos meses (ou anos, no plano anual) esta cobrança paga
  periods integer not null default 1 check (periods between 1 and 36),
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'overdue', 'canceled', 'refunded')),
  provider_status text,
  invoice_url text,
  bank_slip_url text,
  paid_at date,
  -- Como pagou de fato (no UNDEFINED só se sabe depois)
  payment_method text,
  -- Lançamento gerado na baixa (o mesmo do pagamento manual)
  payment_id uuid references public.subscription_payments(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  canceled_at timestamptz,
  unique (provider, provider_charge_id)
);

create index if not exists billing_charges_clinic_idx
  on public.billing_charges (clinic_id, created_at desc);
create index if not exists billing_charges_status_idx
  on public.billing_charges (status, due_date);
create index if not exists billing_charges_payment_idx
  on public.billing_charges (payment_id);

alter table public.billing_charges enable row level security;
revoke all on table public.billing_charges from anon, authenticated;

-- 3. Avisos recebidos ----------------------------------------------------------

create table if not exists public.billing_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'asaas',
  event_id text not null,
  event text not null,
  provider_charge_id text,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  -- O que foi feito ("paid", "ignored: ...") ou o erro, para conferir no painel
  result text,
  unique (provider, event_id)
);

create index if not exists billing_webhook_events_received_idx
  on public.billing_webhook_events (received_at desc);

alter table public.billing_webhook_events enable row level security;
revoke all on table public.billing_webhook_events from anon, authenticated;

-- 4. Lançar pagamento (miolo de platform_register_payment) --------------------

create or replace function public.subscription_record_payment(
  p_clinic_id uuid,
  p_paid_at date,
  p_amount numeric,
  p_method text,
  p_periods integer default 1,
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

  select * into v_sub
  from public.clinic_subscriptions s
  where s.clinic_id = p_clinic_id
  for update;

  if not found then
    raise exception 'Empresa sem assinatura';
  end if;

  v_start := coalesce(p_period_start, v_sub.current_period_end, p_paid_at);
  v_end := (
    v_start
    + case when v_sub.billing_cycle = 'annual' then interval '1 year' else interval '1 month' end
      * coalesce(p_periods, 1)
  )::date;

  insert into public.subscription_payments (
    clinic_id, paid_at, amount, method, billing_cycle, periods,
    period_start, period_end, notes, created_by
  )
  values (
    p_clinic_id, p_paid_at, p_amount, p_method, v_sub.billing_cycle,
    coalesce(p_periods, 1), v_start, v_end, nullif(btrim(p_notes), ''), p_created_by
  )
  returning id into v_payment_id;

  update public.clinic_subscriptions
  set
    current_period_end = v_end,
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

revoke execute on function public.subscription_record_payment(uuid, date, numeric, text, integer, text, date, uuid)
  from public, anon, authenticated;
grant execute on function public.subscription_record_payment(uuid, date, numeric, text, integer, text, date, uuid)
  to service_role;

-- 5. Funções do painel ---------------------------------------------------------

-- Dados para a modal "Nova cobrança": o que já foi usado antes ou, na
-- primeira vez, o que a empresa preencheu em Dados da empresa.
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
    'price', s.price,
    'billing_cycle', s.billing_cycle,
    'current_period_end', s.current_period_end
  )
  into v_result
  from public.clinics c
  left join public.billing_customers bc on bc.clinic_id = c.id
  left join public.clinic_subscriptions s on s.clinic_id = c.id
  where c.id = p_clinic_id;

  if v_result is null then
    raise exception 'Empresa não encontrada';
  end if;

  return v_result;
end;
$$;

revoke execute on function public.platform_billing_customer(uuid) from public, anon;
grant execute on function public.platform_billing_customer(uuid) to authenticated;

-- Lista de cobranças da aba Financeiro. Vencida é calculada aqui também: o
-- aviso de atraso do Asaas pode chegar depois da virada do dia.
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
        'canceled_at', ch.canceled_at
      ) as row_data
    from public.billing_charges ch
    join public.clinics c on c.id = ch.clinic_id
    where (p_clinic_id is null or ch.clinic_id = p_clinic_id)
      -- Período pela data de vencimento (o que se esperava receber)
      and (p_from is null or ch.due_date >= p_from)
      and (p_to is null or ch.due_date <= p_to)
  ) t;

  return jsonb_build_object('today', v_today, 'charges', v_result);
end;
$$;

revoke execute on function public.platform_billing_charges(date, date, uuid) from public, anon;
grant execute on function public.platform_billing_charges(date, date, uuid) to authenticated;

-- Relatório do período. Recebido vem de subscription_payments (manual e
-- automático); taxa e cobranças em aberto vêm de billing_charges.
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
      p.id, p.clinic_id, p.paid_at, p.amount, p.method, p.periods,
      p.period_start, p.period_end, p.created_at,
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
  -- Receita mensal recorrente: assinaturas pagantes, anual dividido por 12
  mrr as (
    select
      coalesce(sum(
        case when s.billing_cycle = 'annual' then s.price / 12 else s.price end
      ), 0) as value,
      count(*) as paying
    from public.clinic_subscriptions s
    where s.status in ('active', 'past_due')
      and coalesce(s.price, 0) > 0
  )
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'today', v_today,
    'received', (select coalesce(sum(amount), 0) from payments),
    'received_count', (select count(*) from payments),
    -- Taxa do Asaas: só das baixas automáticas (manual não tem taxa conhecida)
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
        'month', month, 'amount', amount, 'count', cnt
      ) order by month), '[]'::jsonb)
      from (
        select to_char(paid_at, 'YYYY-MM') as month, sum(amount) as amount, count(*) as cnt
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
        'paid_at', paid_at,
        'amount', amount,
        'net_amount', net_amount,
        'method', method,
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

-- Aba Integração: últimos avisos recebidos
create or replace function public.platform_billing_webhook_events(p_limit integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.platform_assert_admin();

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id,
      'event', e.event,
      'provider_charge_id', e.provider_charge_id,
      'received_at', e.received_at,
      'processed_at', e.processed_at,
      'result', e.result
    ) order by e.received_at desc), '[]'::jsonb)
    from (
      select * from public.billing_webhook_events
      order by received_at desc
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
    ) e
  );
end;
$$;

revoke execute on function public.platform_billing_webhook_events(integer) from public, anon;
grant execute on function public.platform_billing_webhook_events(integer) to authenticated;

-- 6. Funções do webhook (service role) -----------------------------------------

-- Pagamento confirmado: marca a cobrança e lança o pagamento uma vez só.
-- Devolve o que foi feito, para o registro do aviso.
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
    v_charge.periods,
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

revoke execute on function public.billing_mark_paid(text, date, numeric, numeric, text, text)
  from public, anon, authenticated;
grant execute on function public.billing_mark_paid(text, date, numeric, numeric, text, text)
  to service_role;

-- Outras mudanças de situação (vencida, cancelada, estornada, restaurada).
-- Estorno não desfaz o lançamento: o painel avisa e o admin decide.
create or replace function public.billing_set_status(
  p_provider_charge_id text,
  p_status text,
  p_provider_status text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_charge public.billing_charges;
begin
  if p_status not in ('pending', 'overdue', 'canceled', 'refunded') then
    raise exception 'Situação inválida: %', p_status;
  end if;

  select * into v_charge
  from public.billing_charges ch
  where ch.provider = 'asaas' and ch.provider_charge_id = p_provider_charge_id
  for update;

  if not found then
    return 'ignored: cobrança não foi gerada pelo painel';
  end if;

  -- Paga só sai de "paga" por estorno
  if v_charge.status = 'paid' and p_status <> 'refunded' then
    update public.billing_charges
    set provider_status = p_provider_status, updated_at = now()
    where id = v_charge.id;
    return 'ignored: já paga';
  end if;

  update public.billing_charges
  set status = p_status,
      provider_status = p_provider_status,
      canceled_at = case when p_status = 'canceled' then coalesce(canceled_at, now()) else canceled_at end,
      updated_at = now()
  where id = v_charge.id;

  return p_status;
end;
$$;

revoke execute on function public.billing_set_status(text, text, text)
  from public, anon, authenticated;
grant execute on function public.billing_set_status(text, text, text)
  to service_role;

commit;
