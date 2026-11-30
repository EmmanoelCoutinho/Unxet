-- =============================================================================
-- Painéis: chat da equipe e Assistente com IA
--
-- Painel da Unxet (só platform_admins):
--   platform_internal_chat_metrics  mensagens do chat interno no período e no
--                                   total, por empresa
--   platform_messages_by_clinic     mensagens recebidas e enviadas por empresa
--                                   no período
--   platform_ai_usage               respostas e tokens da IA por empresa no
--                                   mês atual e no anterior (o custo é
--                                   calculado na tela com o preço do modelo)
--
-- Painel da empresa (permissão do Painel e relatórios no plano):
--   clinic_ai_activity_today        respostas da IA hoje e ontem até o mesmo
--                                   horário, e o consumo do mês contra o limite
--
-- Só números: nenhum conteúdo de conversa sai daqui.
--
-- Ordem de deploy: aplique antes de publicar o frontend.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- Painel da Unxet: chat da equipe
-- -----------------------------------------------------------------------------
create or replace function public.platform_internal_chat_metrics(
  p_days integer default 30,
  p_timezone text default 'America/Sao_Paulo'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_tz text;
  v_start timestamptz;
begin
  perform public.platform_assert_admin();

  select tz.name into v_tz from pg_timezone_names tz where tz.name = p_timezone;
  v_tz := coalesce(v_tz, 'America/Sao_Paulo');

  -- Últimos N dias corridos, contando hoje (mesma conta do platform_metrics)
  v_start := (((now() at time zone v_tz)::date) - (v_days - 1))::timestamp at time zone v_tz;

  return (
    with per_clinic as (
      select
        m.clinic_id,
        count(*) as total,
        count(*) filter (where m.created_at >= v_start) as period,
        count(distinct m.sender_id) filter (where m.created_at >= v_start) as period_senders
      from public.internal_chat_messages m
      group by m.clinic_id
    )
    select jsonb_build_object(
      'days', v_days,
      'total', coalesce(sum(total), 0),
      'period', coalesce(sum(period), 0),
      'clinics_using', count(*) filter (where period > 0),
      'per_clinic', coalesce(
        jsonb_agg(
          jsonb_build_object(
            'clinic_id', clinic_id,
            'total', total,
            'period', period,
            'period_senders', period_senders
          )
        ),
        '[]'::jsonb
      )
    )
    from per_clinic
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Painel da Unxet: mensagens recebidas e enviadas por empresa no período
-- -----------------------------------------------------------------------------
create or replace function public.platform_messages_by_clinic(
  p_days integer default 30,
  p_timezone text default 'America/Sao_Paulo'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_tz text;
  v_start timestamptz;
begin
  perform public.platform_assert_admin();

  select tz.name into v_tz from pg_timezone_names tz where tz.name = p_timezone;
  v_tz := coalesce(v_tz, 'America/Sao_Paulo');

  v_start := (((now() at time zone v_tz)::date) - (v_days - 1))::timestamp at time zone v_tz;

  return coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'clinic_id', t.clinic_id,
          'inbound', t.inbound,
          'outbound', t.outbound,
          'automated', t.automated
        )
      )
      from (
        select
          c.clinic_id,
          count(*) filter (where m.direction = 'inbound') as inbound,
          count(*) filter (where m.direction = 'outbound') as outbound,
          count(*) filter (where m.direction = 'outbound' and m.is_automated) as automated
        from public.messages m
        join public.conversations c on c.id = m.conversation_id
        where m.created_at >= v_start
        group by c.clinic_id
      ) t
    ),
    '[]'::jsonb
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Painel da Unxet: consumo da IA por empresa (mês atual e anterior)
-- -----------------------------------------------------------------------------
create or replace function public.platform_ai_usage()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_month date := public.clinic_ai_month();
  v_previous date := (public.clinic_ai_month() - interval '1 month')::date;
begin
  perform public.platform_assert_admin();

  return (
    select jsonb_build_object(
      'month', v_month,
      'previous_month', v_previous,
      'clinics', coalesce(
        jsonb_agg(t.clinic order by t.clinic->>'name'),
        '[]'::jsonb
      )
    )
    from (
      select jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'limit', s.ai_replies_addon,
        'current', jsonb_build_object(
          'replies', coalesce(cur.replies, 0),
          'input_tokens', coalesce(cur.input_tokens, 0),
          'output_tokens', coalesce(cur.output_tokens, 0)
        ),
        'previous', jsonb_build_object(
          'replies', coalesce(prev.replies, 0),
          'input_tokens', coalesce(prev.input_tokens, 0),
          'output_tokens', coalesce(prev.output_tokens, 0)
        )
      ) as clinic
      from public.clinics c
      left join public.clinic_subscriptions s on s.clinic_id = c.id
      left join public.clinic_ai_usage cur
        on cur.clinic_id = c.id and cur.month = v_month
      left join public.clinic_ai_usage prev
        on prev.clinic_id = c.id and prev.month = v_previous
      -- Empresas com o adicional ligado ou que usaram a IA nesses dois meses
      where s.ai_replies_addon is not null
         or cur.replies > 0
         or prev.replies > 0
    ) t
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- Painel da empresa: Assistente com IA hoje
-- -----------------------------------------------------------------------------
create or replace function public.clinic_ai_activity_today(
  p_clinic_id uuid,
  p_timezone text default 'America/Sao_Paulo'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_now timestamptz := now();
  v_tz text;
  v_today_start timestamptz;
  v_yesterday_start timestamptz;
  v_limit integer;
  v_month_replies integer;
  v_today integer;
  v_yesterday integer;
begin
  if auth.uid() is null
     or public.has_clinic_permission(p_clinic_id, 'dashboard.view') is not true then
    raise exception 'not allowed';
  end if;

  if public.clinic_has_feature(p_clinic_id, 'analytics') is not true then
    raise exception 'Recurso fora do plano';
  end if;

  select s.ai_replies_addon into v_limit
  from public.clinic_subscriptions s
  where s.clinic_id = p_clinic_id;

  select u.replies into v_month_replies
  from public.clinic_ai_usage u
  where u.clinic_id = p_clinic_id
    and u.month = public.clinic_ai_month();

  -- Adicional desligado e nada usado no mês: a tela não mostra a seção
  if v_limit is null and coalesce(v_month_replies, 0) = 0 then
    return jsonb_build_object('enabled', false);
  end if;

  select tz.name into v_tz from pg_timezone_names tz where tz.name = p_timezone;
  v_tz := coalesce(v_tz, 'America/Sao_Paulo');

  v_today_start := ((v_now at time zone v_tz)::date)::timestamp at time zone v_tz;
  v_yesterday_start := ((v_now at time zone v_tz)::date - 1)::timestamp at time zone v_tz;

  -- Respostas da IA: mensagens do bot marcadas com payload.bot.ai_reply
  select
    count(*) filter (where m.created_at >= v_today_start),
    count(*) filter (
      where m.created_at < v_today_start
        and m.created_at <= v_now - (v_today_start - v_yesterday_start)
    )
  into v_today, v_yesterday
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  where c.clinic_id = p_clinic_id
    and m.direction = 'outbound'
    and m.created_at >= v_yesterday_start
    and m.created_at <= v_now
    and m.payload -> 'bot' ->> 'ai_reply' = 'true';

  return jsonb_build_object(
    'enabled', true,
    'limit', v_limit,
    'monthReplies', coalesce(v_month_replies, 0),
    'today', coalesce(v_today, 0),
    'yesterdaySoFar', coalesce(v_yesterday, 0)
  );
end;
$$;

revoke execute on function public.platform_internal_chat_metrics(integer, text) from public, anon;
revoke execute on function public.platform_messages_by_clinic(integer, text) from public, anon;
revoke execute on function public.platform_ai_usage() from public, anon;
revoke execute on function public.clinic_ai_activity_today(uuid, text) from public, anon;
grant execute on function public.platform_internal_chat_metrics(integer, text) to authenticated;
grant execute on function public.platform_messages_by_clinic(integer, text) to authenticated;
grant execute on function public.platform_ai_usage() to authenticated;
grant execute on function public.clinic_ai_activity_today(uuid, text) to authenticated;

commit;
