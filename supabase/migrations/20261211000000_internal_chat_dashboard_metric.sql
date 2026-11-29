-- =============================================================================
-- Painel: mensagens enviadas no chat da equipe hoje
--
-- Conta as mensagens do chat interno da empresa (canal Geral e conversas
-- diretas) desde a meia-noite, comparando com ontem até o mesmo horário, no
-- fuso de quem está olhando. Só números: o conteúdo das conversas diretas
-- continua visível apenas para quem participa delas.
--
-- Mesmas travas do operational_now: permissão do Painel e recurso de
-- relatórios no plano.
--
-- Ordem de deploy: aplique antes de publicar o frontend.
-- =============================================================================

begin;

-- A contagem filtra por empresa e horário
create index if not exists internal_chat_messages_clinic_created_idx
  on public.internal_chat_messages (clinic_id, created_at);

create or replace function public.internal_chat_activity_today(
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

  select tz.name into v_tz from pg_timezone_names tz where tz.name = p_timezone;
  v_tz := coalesce(v_tz, 'America/Sao_Paulo');

  -- Meia-noite de hoje e de ontem no fuso de quem está olhando
  v_today_start := ((v_now at time zone v_tz)::date)::timestamp at time zone v_tz;
  v_yesterday_start := ((v_now at time zone v_tz)::date - 1)::timestamp at time zone v_tz;

  select
    count(*) filter (where m.created_at >= v_today_start),
    count(*) filter (
      where m.created_at < v_today_start
        and m.created_at <= v_now - (v_today_start - v_yesterday_start)
    )
  into v_today, v_yesterday
  from public.internal_chat_messages m
  where m.clinic_id = p_clinic_id
    and m.created_at >= v_yesterday_start
    and m.created_at <= v_now;

  return jsonb_build_object(
    'today', coalesce(v_today, 0),
    'yesterdaySoFar', coalesce(v_yesterday, 0)
  );
end;
$$;

revoke execute on function public.internal_chat_activity_today(uuid, text) from public, anon;
grant execute on function public.internal_chat_activity_today(uuid, text) to authenticated;

commit;
