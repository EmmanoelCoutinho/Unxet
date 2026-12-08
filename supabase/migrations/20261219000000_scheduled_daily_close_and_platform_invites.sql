-- Cópia da 20261216000000 (igual à da produção), para rodar também na develop, que
-- gravou outra migration nessa versão. Na produção roda de novo sem efeito.
-- Versões 20261215 a 20261223: a produção e a develop gravaram migrations
-- diferentes nas versões 20261215, 20261216 e 20261217 (hotfixes da main x
-- features da develop). O CLI compara só a versão, então as da main ganharam
-- cópias em 20261218 a 20261220 (para rodarem também na develop) e as da
-- develop foram para 20261221 (MFA do painel), 20261222 (catálogo) e
-- 20261223 (memória da IA). Todas podem rodar de novo sem efeito.

-- =============================================================================
-- 1. Fechamento diário em horário fixo
--
-- Nova opção em "Automações do chat": todo dia, no horário escolhido (ex.:
-- 19:00, horário de Brasília), todas as conversas abertas ou pendentes da
-- empresa são encerradas.
--
-- - O job roda a cada minuto e fecha uma única vez por dia
--   (scheduled_close_last_run_on). Conversas reabertas depois do horário só
--   fecham no dia seguinte.
-- - Ligar a opção ou mudar o horário depois do horário do dia não fecha nada
--   na hora (gatilho scheduled_close_skip_past_today): começa no dia seguinte.
-- - Só age até 1 hora depois do horário (o job atrasado não fecha de
--   madrugada).
-- - Mesmo registro do fechamento automático (closed_automatically), com
--   reason = 'scheduled_daily_close'. Não envia pesquisa de satisfação.
--
-- 2. Convites pendentes no painel da Unxet
--
-- platform_pending_invites lista as contas da empresa que ainda não
-- aceitaram o convite (o primeiro usuário primeiro), para o painel reenviar
-- o link pela function resend-invite (que passa a aceitar administradores da
-- plataforma).
--
-- Ordem de deploy: esta migration, a function resend-invite e depois o front.
-- =============================================================================

begin;

alter table public.conversation_automation_settings
  add column if not exists scheduled_close_enabled boolean not null default false,
  add column if not exists scheduled_close_time time,
  add column if not exists scheduled_close_last_run_on date;

alter table public.conversation_automation_settings
  drop constraint if exists chk_scheduled_close_time;
alter table public.conversation_automation_settings
  add constraint chk_scheduled_close_time
  check (scheduled_close_enabled = false or scheduled_close_time is not null);

-- Ligar a opção ou mudar o horário para um horário que já passou hoje não
-- fecha nada na hora: começa no dia seguinte
create or replace function public.scheduled_close_skip_past_today()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_local timestamp := now() at time zone 'America/Sao_Paulo';
begin
  if new.scheduled_close_enabled
     and new.scheduled_close_time is not null
     and (
       tg_op = 'INSERT'
       or old.scheduled_close_enabled is distinct from new.scheduled_close_enabled
       or old.scheduled_close_time is distinct from new.scheduled_close_time
     )
     and v_local >= v_local::date + new.scheduled_close_time then
    new.scheduled_close_last_run_on := v_local::date;
  end if;
  return new;
end;
$$;

revoke execute on function public.scheduled_close_skip_past_today() from public, anon, authenticated;

drop trigger if exists trg_scheduled_close_skip_past_today on public.conversation_automation_settings;
create trigger trg_scheduled_close_skip_past_today
  before insert or update on public.conversation_automation_settings
  for each row execute function public.scheduled_close_skip_past_today();

create or replace function public.job_conversation_scheduled_close()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_local timestamp := now() at time zone 'America/Sao_Paulo';
  v_today date := v_local::date;
  v_count integer := 0;
begin
  with due as (
    -- Marca o dia antes de fechar: cada empresa roda uma vez por dia
    update public.conversation_automation_settings s
       set scheduled_close_last_run_on = v_today
     where s.scheduled_close_enabled = true
       and s.scheduled_close_time is not null
       and (s.scheduled_close_last_run_on is null or s.scheduled_close_last_run_on < v_today)
       and v_local >= v_today + s.scheduled_close_time
       and v_local < v_today + s.scheduled_close_time + interval '1 hour'
    returning s.clinic_id, s.scheduled_close_time
  ),
  updated as (
    update public.conversations c
       set status = 'closed',
           closed_at = now(),
           auto_closed_at = now(),
           auto_closed_reason = 'scheduled_daily_close',
           status_changed_at = now(),
           updated_at = now()
      from due d
     where c.clinic_id = d.clinic_id
       and c.status in ('open', 'pending')
    returning c.id, d.scheduled_close_time
  ),
  inserted_events as (
    insert into public.conversation_events (
      conversation_id,
      event_type,
      performed_by,
      metadata,
      created_at
    )
    select
      u.id,
      'closed_automatically',
      null,
      jsonb_build_object(
        'reason', 'scheduled_daily_close',
        'source', 'system',
        'automation', 'scheduled_close',
        'scheduled_time', to_char(u.scheduled_close_time, 'HH24:MI')
      ),
      now()
    from updated u
    returning conversation_id
  )
  select count(*) into v_count from updated;

  return v_count;
end;
$$;

revoke execute on function public.job_conversation_scheduled_close() from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. Convites pendentes de uma empresa (painel da Unxet)
-- -----------------------------------------------------------------------------
create or replace function public.platform_pending_invites(p_clinic_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.platform_assert_admin();

  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'user_id', cu.user_id,
        'name', cu.name,
        'email', cu.email,
        'role', cu.role,
        'invited_at', cu.invited_at,
        -- O primeiro usuário é o administrador criado no onboarding: a conta
        -- mais antiga (invited_at muda a cada reenvio, created_at não)
        'is_first_user', cu.user_id = (
          select f.user_id
          from public.clinic_users f
          left join auth.users au on au.id = f.user_id
          where f.clinic_id = p_clinic_id
            and f.role = 'admin'
            and not f.is_implementation
          order by au.created_at asc nulls last, f.invited_at asc nulls last, f.user_id
          limit 1
        )
      )
      order by (cu.role = 'admin') desc, cu.invited_at asc nulls last, cu.email
    )
    from public.clinic_users cu
    where cu.clinic_id = p_clinic_id
      and not cu.is_implementation
      and cu.accepted_at is null
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.platform_pending_invites(uuid) from public, anon;
grant execute on function public.platform_pending_invites(uuid) to authenticated;

commit;

-- -----------------------------------------------------------------------------
-- Agendamento (a cada minuto; reagendar com o mesmo nome substitui o job)
-- -----------------------------------------------------------------------------
create extension if not exists pg_cron;

select cron.schedule(
  'conversation-scheduled-close',
  '* * * * *',
  $$select public.job_conversation_scheduled_close();$$
);
