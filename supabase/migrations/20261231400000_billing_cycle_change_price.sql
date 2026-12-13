-- =============================================================================
-- Valor combinado ao trocar de ciclo
--
-- clinic_subscriptions.price é o valor combinado no ciclo da assinatura
-- (ex.: R$ 189,00 por mês no Essencial, com desconto). Desde 20261231300000,
-- pagar anual uma empresa mensal muda a assinatura para anual, mas o price
-- ficava 189 e a próxima anuidade sairia por R$ 189,00.
--
-- Agora, quando o pagamento muda o ciclo, o valor pago passa a ser o valor
-- combinado do ciclo novo. Mesmo ciclo: nada muda.
-- =============================================================================

begin;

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
    -- Mudou de ciclo: o valor combinado antigo era do outro ciclo. O valor
    -- pago vira o novo combinado (desconto continua valendo); pago zerado
    -- volta para o preço do plano.
    price = case
      when v_cycle = v_sub.billing_cycle then price
      when p_amount > 0 then p_amount
      else null
    end,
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

commit;
