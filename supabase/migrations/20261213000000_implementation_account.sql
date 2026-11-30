-- =============================================================================
-- Conta de implantação
--
-- A empresa pode ter uma conta de administrador da Unxet, para quem faz a
-- implantação. Ela é criada no onboarding (o primeiro usuário vira opcional)
-- ou depois, e é encerrada pelo painel.
--
-- - Não ocupa vaga de atendente, não é de nenhum departamento e não conta
--   como administrador da empresa.
-- - A empresa vê a conta, mas não altera nem exclui.
-- - Encerrar exige outro administrador que já aceitou o convite.
--
-- Ordem de deploy: esta migration, depois as functions (admin-onboard-clinic,
-- admin-implementation-account, delete-attendant), depois o front.
-- A function antiga admin-onboard-clinic continua funcionando com a RPC nova.
-- =============================================================================

begin;

alter table public.clinic_users
  add column if not exists is_implementation boolean not null default false;

-- Uma por empresa
create unique index if not exists clinic_users_implementation_key
  on public.clinic_users (clinic_id) where is_implementation;

-- Registro de quem criou e encerrou (fica mesmo se a conta ou a empresa sair)
create table if not exists public.platform_implementation_log (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid references public.clinics (id) on delete set null,
  clinic_name text,
  user_id uuid not null,
  name text,
  email text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null,
  ended_at timestamptz,
  ended_by uuid references auth.users (id) on delete set null
);

alter table public.platform_implementation_log enable row level security;
revoke all on table public.platform_implementation_log from anon, authenticated;
grant all on table public.platform_implementation_log to service_role;

-- Só o servidor (sem auth.uid()) cria, marca, altera ou remove a conta
create or replace function public.protect_implementation_account()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.is_implementation then
      raise exception 'A conta de implantação só pode ser criada pela Unxet.';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.is_implementation then
      raise exception 'A conta de implantação só pode ser encerrada pela Unxet.';
    end if;
    return old;
  end if;

  -- A própria pessoa ainda muda o nome dela
  if new.is_implementation is distinct from old.is_implementation
     or (old.is_implementation and (
       old.user_id <> auth.uid()
       or new.user_id is distinct from old.user_id
       or new.role is distinct from old.role
       or new.role_id is distinct from old.role_id
       or new.department_id is distinct from old.department_id
       or new.email is distinct from old.email
     )) then
    raise exception 'A conta de implantação só pode ser alterada pela Unxet.';
  end if;
  return new;
end;
$$;

revoke execute on function public.protect_implementation_account() from public, anon, authenticated;

drop trigger if exists trg_protect_implementation_account on public.clinic_users;
create trigger trg_protect_implementation_account
  before insert or update or delete on public.clinic_users
  for each row execute function public.protect_implementation_account();

-- -----------------------------------------------------------------------------
-- Vagas do plano: a conta de implantação não conta
-- -----------------------------------------------------------------------------
create or replace function public.clinic_can_add_attendant(
  p_clinic_id uuid,
  p_email text default null
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_max integer := public.clinic_max_attendants(p_clinic_id);
  v_count integer;
begin
  if v_max is null then
    return true;
  end if;

  if p_email is not null and exists (
    select 1 from public.clinic_users cu
    where cu.clinic_id = p_clinic_id
      and lower(cu.email) = lower(btrim(p_email))
  ) then
    return true;
  end if;

  select count(*) into v_count
  from public.clinic_users cu
  where cu.clinic_id = p_clinic_id
    and not cu.is_implementation;

  return v_count < v_max;
end;
$$;

create or replace function public.enforce_plan_attendants()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_max integer := public.clinic_max_attendants(new.clinic_id);
begin
  if new.is_implementation then
    return new;
  end if;

  -- Upsert de quem já é da empresa (reconvite): o gatilho roda antes do
  -- ON CONFLICT, mas não ocupa vaga nova
  if exists (
    select 1 from public.clinic_users cu
    where cu.user_id = new.user_id and cu.clinic_id = new.clinic_id
  ) then
    return new;
  end if;

  if v_max is not null
     and (select count(*) from public.clinic_users cu where cu.clinic_id = new.clinic_id and not cu.is_implementation)
         >= v_max then
    raise exception 'A empresa pode ter até % atendentes. Fale com a Unxet para liberar mais.', v_max
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Criar
-- -----------------------------------------------------------------------------
create or replace function public.platform_add_implementation(
  p_clinic_id uuid,
  p_user_id uuid,
  p_name text,
  p_email text,
  p_created_by uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clinic_name text;
begin
  select c.name into v_clinic_name from public.clinics c where c.id = p_clinic_id for update;
  if not found then
    raise exception 'Empresa não encontrada';
  end if;
  if exists (
    select 1 from public.clinic_users cu
    where cu.clinic_id = p_clinic_id and cu.is_implementation
  ) then
    raise exception 'A empresa já tem uma conta de implantação.';
  end if;

  -- Já nasce com senha: não há convite a aceitar
  insert into public.clinic_users (
    clinic_id, user_id, role, name, email, invited_at, accepted_at, is_implementation
  )
  values (
    p_clinic_id, p_user_id, 'admin', nullif(btrim(p_name), ''), lower(btrim(p_email)),
    now(), now(), true
  );

  insert into public.platform_implementation_log (
    clinic_id, clinic_name, user_id, name, email, created_by
  )
  values (
    p_clinic_id, v_clinic_name, p_user_id, nullif(btrim(p_name), ''), lower(btrim(p_email)),
    p_created_by
  );
end;
$$;

revoke execute on function public.platform_add_implementation(uuid, uuid, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.platform_add_implementation(uuid, uuid, text, text, uuid)
  to service_role;

drop function if exists public.platform_onboard_clinic(text, uuid, text, text, text, text, date, text, numeric, integer, jsonb);

create or replace function public.platform_onboard_clinic(
  p_clinic_name text,
  p_user_id uuid,
  p_user_name text,
  p_user_email text,
  p_plan_code text default 'essencial',
  p_status text default 'active',
  p_current_period_end date default null,
  p_billing_cycle text default 'monthly',
  p_price numeric default null,
  p_whatsapp_numbers_addon integer default null,
  -- [{ "user_id": uuid, "name": text, "email": text, "role": "admin" | "agent" }]
  p_extra_users jsonb default '[]'::jsonb,
  -- { "user_id": uuid, "name": text, "email": text, "created_by": uuid }
  p_implementation jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clinic_id uuid;
  v_department_id uuid;
  v_plan public.subscription_plans;
  v_extra jsonb := coalesce(p_extra_users, '[]'::jsonb);
  v_item jsonb;
  v_role text;
begin
  if coalesce(btrim(p_clinic_name), '') = '' then
    raise exception 'Informe o nome da empresa';
  end if;

  select * into v_plan from public.subscription_plans p where p.code = p_plan_code;
  if not found then
    raise exception 'Plano inválido';
  end if;

  if jsonb_typeof(v_extra) <> 'array' then
    raise exception 'Lista de contas inválida';
  end if;

  -- Sem primeiro usuário, alguém precisa conseguir entrar: a implantação
  if p_user_id is null and p_implementation is null then
    raise exception 'Informe o primeiro usuário ou a conta de implantação';
  end if;

  if v_plan.max_attendants is not null
     and (case when p_user_id is null then 0 else 1 end) + jsonb_array_length(v_extra) > v_plan.max_attendants then
    raise exception 'O plano % permite até % atendentes.', v_plan.name, v_plan.max_attendants
      using errcode = 'P0001';
  end if;

  insert into public.clinics (name)
  values (btrim(p_clinic_name))
  returning id into v_clinic_id;

  -- Antes do departamento e dos usuários: as travas já leem o plano certo
  insert into public.clinic_subscriptions (
    clinic_id, plan_code, status, current_period_end, billing_cycle, price,
    whatsapp_numbers_addon
  )
  values (
    v_clinic_id, p_plan_code, p_status, p_current_period_end, p_billing_cycle, p_price,
    p_whatsapp_numbers_addon
  );

  -- O webhook só aceita mensagens se houver um departamento padrão ATIVO
  insert into public.departments (clinic_id, name, slug, is_default, is_active)
  values (v_clinic_id, 'Recepção', 'recepcao', true, true)
  returning id into v_department_id;

  if p_user_id is not null then
    insert into public.clinic_users (
      clinic_id, user_id, role, name, department_id, email, invited_at
    )
    values (
      v_clinic_id,
      p_user_id,
      'admin',
      nullif(btrim(p_user_name), ''),
      v_department_id,
      lower(btrim(p_user_email)),
      now()
    );

    insert into public.department_members (department_id, clinic_user_id)
    values (v_department_id, p_user_id);
  end if;

  if p_implementation is not null then
    perform public.platform_add_implementation(
      v_clinic_id,
      (p_implementation->>'user_id')::uuid,
      p_implementation->>'name',
      p_implementation->>'email',
      (p_implementation->>'created_by')::uuid
    );
  end if;

  for v_item in select * from jsonb_array_elements(v_extra)
  loop
    v_role := coalesce(v_item->>'role', 'agent');
    if v_role not in ('admin', 'agent') then
      raise exception 'Papel inválido para %', v_item->>'email';
    end if;

    insert into public.clinic_users (
      clinic_id, user_id, role, name, department_id, email, invited_at
    )
    values (
      v_clinic_id,
      (v_item->>'user_id')::uuid,
      v_role,
      nullif(btrim(v_item->>'name'), ''),
      v_department_id,
      lower(btrim(v_item->>'email')),
      now()
    );

    insert into public.department_members (department_id, clinic_user_id)
    values (v_department_id, (v_item->>'user_id')::uuid);
  end loop;

  return jsonb_build_object(
    'clinic_id', v_clinic_id,
    'department_id', v_department_id
  );
end;
$$;

revoke execute on function public.platform_onboard_clinic(text, uuid, text, text, text, text, date, text, numeric, integer, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.platform_onboard_clinic(text, uuid, text, text, text, text, date, text, numeric, integer, jsonb, jsonb)
  to service_role;

-- -----------------------------------------------------------------------------
-- Encerrar. Devolve o id da conta, que a edge function apaga do Auth.
-- -----------------------------------------------------------------------------
create or replace function public.platform_end_implementation(
  p_clinic_id uuid,
  p_ended_by uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
begin
  -- Trava as contas da empresa: nenhum admin sai enquanto conferimos
  perform 1 from public.clinic_users cu where cu.clinic_id = p_clinic_id for update;

  select cu.user_id into v_user_id
  from public.clinic_users cu
  where cu.clinic_id = p_clinic_id and cu.is_implementation;
  if v_user_id is null then
    raise exception 'A empresa não tem conta de implantação.';
  end if;

  if not exists (
    select 1 from public.clinic_users cu
    where cu.clinic_id = p_clinic_id
      and cu.role = 'admin'
      and not cu.is_implementation
      and cu.accepted_at is not null
  ) then
    raise exception 'Nenhum administrador da empresa aceitou o convite ainda. Convide um pela tela Atendentes e espere o aceite antes de encerrar.';
  end if;

  -- Conversas em atendimento voltam para a fila do setor
  update public.conversations
     set assigned_user_id = null, status = 'pending', updated_at = now()
   where clinic_id = p_clinic_id
     and assigned_user_id = v_user_id
     and status = 'open';

  -- A conta sai do Auth de forma lógica: a cascata não dispara
  delete from public.push_subscriptions where user_id = v_user_id;
  delete from public.conversation_participants where user_id = v_user_id;
  delete from public.clinic_users where clinic_id = p_clinic_id and user_id = v_user_id;

  update public.platform_implementation_log
     set ended_at = now(), ended_by = p_ended_by
   where user_id = v_user_id and ended_at is null;

  return v_user_id;
end;
$$;

revoke execute on function public.platform_end_implementation(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.platform_end_implementation(uuid, uuid)
  to service_role;

-- -----------------------------------------------------------------------------
-- Painel: assinantes e métricas
-- -----------------------------------------------------------------------------
create or replace function public.platform_subscriptions()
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

  with
  people as (
    select
      cu.clinic_id,
      count(*) as attendants,
      count(*) filter (where cu.accepted_at is null) as pending_invites
    from public.clinic_users cu
    where not cu.is_implementation
    group by cu.clinic_id
  ),
  channel as (
    select
      cc.clinic_id,
      count(*) filter (where cc.channel = 'whatsapp') as whatsapp,
      count(*) filter (where cc.channel = 'instagram') as instagram,
      count(*) filter (where cc.channel = 'messenger') as messenger
    from public.channel_connections cc
    where cc.status = 'connected'
    group by cc.clinic_id
  ),
  qr as (
    select cc.clinic_id, count(*) as numbers
    from public.channel_connections cc
    where cc.provider = 'evolution'
      and cc.channel = 'whatsapp'
      and cc.archived_at is null
    group by cc.clinic_id
  ),
  bot as (
    select b.clinic_id, count(*) as active
    from public.bots b
    where b.status = 'active' and not b.is_deleted
    group by b.clinic_id
  ),
  dept as (
    select d.clinic_id, count(*) as extra
    from public.departments d
    where not d.is_default and d.is_active
    group by d.clinic_id
  ),
  scheduled as (
    select sm.clinic_id, count(*) as pending
    from public.scheduled_messages sm
    where sm.status in ('scheduled', 'processing')
    group by sm.clinic_id
  ),
  last_msg as (
    select c.clinic_id, max(c.last_message_at) as last_message_at
    from public.conversations c
    where c.clinic_id is not null
    group by c.clinic_id
  ),
  last_payment as (
    select distinct on (p.clinic_id)
      p.clinic_id, p.paid_at, p.amount, p.method
    from public.subscription_payments p
    order by p.clinic_id, p.paid_at desc, p.created_at desc
  )
  select jsonb_build_object(
    'generated_at', now(),
    'today', public.subscription_today(),
    'whatsapp_recovery_enabled', coalesce((select ps.whatsapp_recovery_enabled from public.platform_settings ps limit 1), true),
    'plans', (
      select coalesce(jsonb_agg(to_jsonb(p) order by p.position), '[]'::jsonb)
      from public.subscription_plans p
    ),
    'clinics', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'created_at', c.created_at,
          'plan_code', coalesce(s.plan_code, 'empresarial'),
          'status', coalesce(s.status, 'active'),
          'current_period_end', s.current_period_end,
          'billing_cycle', coalesce(s.billing_cycle, 'monthly'),
          'price', s.price,
          'grace_days', coalesce(s.grace_days, 10),
          'whatsapp_numbers_addon', s.whatsapp_numbers_addon,
          'extra_attendants', s.extra_attendants,
          'blocked_at', s.blocked_at,
          'blocked_reason', s.blocked_reason,
          'notes', s.notes,
          'updated_at', s.updated_at,
          'last_payment_at', lp.paid_at,
          'last_payment_amount', lp.amount,
          'last_payment_method', lp.method,
          'attendants', coalesce(pe.attendants, 0),
          'pending_invites', coalesce(pe.pending_invites, 0),
          'whatsapp', coalesce(ch.whatsapp, 0),
          'qr_numbers', coalesce(qr.numbers, 0),
          'instagram', coalesce(ch.instagram, 0),
          'messenger', coalesce(ch.messenger, 0),
          'active_bots', coalesce(bo.active, 0),
          'extra_departments', coalesce(de.extra, 0),
          'pending_scheduled', coalesce(sc.pending, 0),
          'last_message_at', lm.last_message_at,
          'whatsapp_recovery_disabled', c.whatsapp_recovery_disabled,
          'implementation', (
            select jsonb_build_object(
              'user_id', iu.user_id,
              'name', iu.name,
              'email', iu.email,
              'since', iu.invited_at,
              -- Encerrar só com outro administrador já dentro do sistema
              'client_admin_ready', exists (
                select 1 from public.clinic_users ca
                where ca.clinic_id = c.id
                  and ca.role = 'admin'
                  and not ca.is_implementation
                  and ca.accepted_at is not null
              )
            )
            from public.clinic_users iu
            where iu.clinic_id = c.id and iu.is_implementation
          )
        )
        order by c.name
      )
      from public.clinics c
      left join public.clinic_subscriptions s on s.clinic_id = c.id
      left join people pe on pe.clinic_id = c.id
      left join channel ch on ch.clinic_id = c.id
      left join qr on qr.clinic_id = c.id
      left join bot bo on bo.clinic_id = c.id
      left join dept de on de.clinic_id = c.id
      left join scheduled sc on sc.clinic_id = c.id
      left join last_msg lm on lm.clinic_id = c.id
      left join last_payment lp on lp.clinic_id = c.id
    ), '[]'::jsonb)
  )
  into v_result;

  return v_result;
end;
$$;

create or replace function public.platform_metrics(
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
  v_today date;
  v_start timestamptz;
  v_result jsonb;
begin
  if auth.uid() is null
     or not exists (
       select 1 from public.platform_admins pa where pa.user_id = auth.uid()
     ) then
    raise exception 'Não autorizado' using errcode = '42501';
  end if;

  -- Fuso do navegador; cai no padrão se vier algo desconhecido
  select tz.name into v_tz from pg_timezone_names tz where tz.name = p_timezone;
  v_tz := coalesce(v_tz, 'America/Sao_Paulo');

  -- Últimos N dias corridos, contando hoje
  v_today := (now() at time zone v_tz)::date;
  v_start := (v_today - (v_days - 1))::timestamp at time zone v_tz;

  with
  -- Uma passada pelas mensagens, agrupada por empresa
  msg as materialized (
    select
      c.clinic_id,
      count(*) as total,
      count(*) filter (where m.created_at >= v_start) as period,
      count(*) filter (where m.created_at >= v_start and m.direction = 'inbound') as period_inbound,
      count(*) filter (where m.created_at >= v_start and m.direction = 'outbound') as period_outbound,
      count(*) filter (where m.created_at >= v_start and m.is_automated) as period_automated,
      count(*) filter (where m.type = 'image') as images,
      count(*) filter (where m.type = 'image' and m.created_at >= v_start) as period_images,
      count(*) filter (where m.type = 'audio') as audios,
      count(*) filter (where m.type = 'audio' and m.created_at >= v_start) as period_audios,
      count(*) filter (where m.type = 'video') as videos,
      count(*) filter (where m.type = 'video' and m.created_at >= v_start) as period_videos,
      count(*) filter (where m.type = 'document') as documents,
      count(*) filter (where m.type = 'document' and m.created_at >= v_start) as period_documents,
      count(*) filter (where m.type = 'sticker') as stickers,
      count(*) filter (where m.type = 'sticker' and m.created_at >= v_start) as period_stickers,
      count(*) filter (where btrim(coalesce(m.transcript_text, '')) <> '') as transcribed,
      count(*) filter (
        where btrim(coalesce(m.transcript_text, '')) <> '' and m.created_at >= v_start
      ) as period_transcribed,
      max(m.created_at) as last_message_at
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
    where c.clinic_id is not null
    group by c.clinic_id
  ),
  conv as materialized (
    select
      c.clinic_id,
      count(*) as total,
      count(*) filter (where c.created_at >= v_start) as period,
      count(*) filter (where c.status = 'open') as open,
      count(*) filter (where c.status = 'pending') as pending,
      count(*) filter (where c.status = 'closed') as closed
    from public.conversations c
    where c.clinic_id is not null
    group by c.clinic_id
  ),
  people as materialized (
    select
      cu.clinic_id,
      count(*) as total,
      count(*) filter (where cu.role = 'admin') as admins,
      count(*) filter (where cu.role = 'agent') as agents,
      count(*) filter (where u.last_sign_in_at >= v_start) as active
    from public.clinic_users cu
    join auth.users u on u.id = cu.user_id
    where not cu.is_implementation
    group by cu.clinic_id
  ),
  contact as materialized (
    select
      ct.clinic_id,
      count(*) as total,
      count(*) filter (where ct.created_at >= v_start) as period
    from public.contacts ct
    where ct.clinic_id is not null
    group by ct.clinic_id
  ),
  channel as materialized (
    select
      cc.clinic_id,
      count(*) as connected,
      count(*) filter (where cc.provider = 'evolution') as connected_qr,
      count(*) filter (where cc.provider = 'meta') as connected_official
    from public.channel_connections cc
    where cc.status = 'connected'
    group by cc.clinic_id
  ),
  -- 1ª resposta humana depois da 1ª mensagem do cliente (bot não conta)
  first_response as materialized (
    select extract(epoch from (fo.at - fi.at))::numeric as seconds
    from public.conversations c
    cross join lateral (
      select min(m.created_at) as at
      from public.messages m
      where m.conversation_id = c.id
        and m.direction = 'inbound'
    ) fi
    cross join lateral (
      select min(m.created_at) as at
      from public.messages m
      where m.conversation_id = c.id
        and m.direction = 'outbound'
        and m.is_automated = false
        and m.created_at >= fi.at
    ) fo
    where c.created_at >= v_start
      and fi.at is not null
      and fo.at is not null
  ),
  bot_sessions as materialized (
    select
      count(*) as period,
      -- o bot levou a conversa até o fim do fluxo, sem precisar de atendente
      count(*) filter (where s.ended_reason = 'flow_end') as resolved,
      count(*) filter (where s.ended_reason in ('handoff', 'human_reply')) as handed_off
    from public.conversation_bot_sessions s
    where s.started_at >= v_start
  ),
  survey as materialized (
    select
      count(*) as sent,
      count(*) filter (where s.status = 'answered') as answered,
      -- notas convertidas para 1 a 5 (cada empresa pode usar outra escala)
      avg(public.survey_score_in_scale(s.score, s.scale_min, s.scale_max, 1, 5))
        filter (where s.status = 'answered') as avg_score
    from public.satisfaction_surveys s
    where s.sent_at >= v_start
  ),
  daily as materialized (
    select
      d.day::date as day,
      coalesce(x.inbound, 0) as inbound,
      coalesce(x.outbound, 0) as outbound
    from generate_series(v_today - (v_days - 1), v_today, interval '1 day') as d(day)
    left join (
      select
        (m.created_at at time zone v_tz)::date as day,
        count(*) filter (where m.direction = 'inbound') as inbound,
        count(*) filter (where m.direction = 'outbound') as outbound
      from public.messages m
      where m.created_at >= v_start
      group by 1
    ) x on x.day = d.day::date
  ),
  by_channel as materialized (
    select c.channel::text as channel, count(*) as conversations
    from public.conversations c
    where c.created_at >= v_start
    group by c.channel
  ),
  per_clinic as materialized (
    select
      cl.id,
      cl.name,
      cl.created_at,
      coalesce(p.total, 0) as people,
      coalesce(p.active, 0) as active_people,
      coalesce(ch.connected, 0) as channels,
      coalesce(ct.total, 0) as contacts,
      coalesce(cv.total, 0) as conversations,
      coalesce(cv.period, 0) as period_conversations,
      coalesce(mg.total, 0) as messages,
      coalesce(mg.period, 0) as period_messages,
      mg.last_message_at
    from public.clinics cl
    left join people p on p.clinic_id = cl.id
    left join channel ch on ch.clinic_id = cl.id
    left join contact ct on ct.clinic_id = cl.id
    left join conv cv on cv.clinic_id = cl.id
    left join msg mg on mg.clinic_id = cl.id
  )
  select jsonb_build_object(
    'days', v_days,
    'start', v_start,
    'generated_at', now(),
    'clinics', jsonb_build_object(
      'total', (select count(*) from per_clinic),
      'new', (select count(*) from per_clinic where created_at >= v_start),
      -- empresa "ativa" = trocou ao menos uma mensagem no período
      'active', (select count(*) from per_clinic where period_messages > 0)
    ),
    'people', (
      select jsonb_build_object(
        'total', coalesce(sum(total), 0),
        'admins', coalesce(sum(admins), 0),
        'agents', coalesce(sum(agents), 0),
        'active', coalesce(sum(active), 0)
      ) from people
    ),
    'contacts', (
      select jsonb_build_object(
        'total', coalesce(sum(total), 0),
        'new', coalesce(sum(period), 0)
      ) from contact
    ),
    'conversations', (
      select jsonb_build_object(
        'total', coalesce(sum(total), 0),
        'period', coalesce(sum(period), 0),
        'open', coalesce(sum(open), 0),
        'pending', coalesce(sum(pending), 0),
        'closed', coalesce(sum(closed), 0)
      ) from conv
    ),
    'conversations_by_channel', coalesce(
      (select jsonb_agg(jsonb_build_object('channel', channel, 'conversations', conversations)
                        order by conversations desc) from by_channel),
      '[]'::jsonb
    ),
    'messages', (
      select jsonb_build_object(
        'total', coalesce(sum(total), 0),
        'period', coalesce(sum(period), 0),
        'period_inbound', coalesce(sum(period_inbound), 0),
        'period_outbound', coalesce(sum(period_outbound), 0),
        'period_automated', coalesce(sum(period_automated), 0)
      ) from msg
    ),
    'media', (
      select jsonb_build_object(
        'images', jsonb_build_object('total', coalesce(sum(images), 0), 'period', coalesce(sum(period_images), 0)),
        'audios', jsonb_build_object('total', coalesce(sum(audios), 0), 'period', coalesce(sum(period_audios), 0)),
        'videos', jsonb_build_object('total', coalesce(sum(videos), 0), 'period', coalesce(sum(period_videos), 0)),
        'documents', jsonb_build_object('total', coalesce(sum(documents), 0), 'period', coalesce(sum(period_documents), 0)),
        'stickers', jsonb_build_object('total', coalesce(sum(stickers), 0), 'period', coalesce(sum(period_stickers), 0)),
        'transcribed', jsonb_build_object('total', coalesce(sum(transcribed), 0), 'period', coalesce(sum(period_transcribed), 0))
      ) from msg
    ),
    'channels', (
      select jsonb_build_object(
        'connected', coalesce(sum(connected), 0),
        'connected_qr', coalesce(sum(connected_qr), 0),
        'connected_official', coalesce(sum(connected_official), 0)
      ) from channel
    ),
    'bots', jsonb_build_object(
      'active', (
        select count(*) from public.bots b
        where b.status = 'active' and b.published and not b.is_deleted
      ),
      'sessions', (select period from bot_sessions),
      'resolved', (select resolved from bot_sessions),
      'handed_off', (select handed_off from bot_sessions)
    ),
    'first_response', (
      select jsonb_build_object(
        'conversations', count(*),
        'avg_seconds', round(avg(seconds)),
        'median_seconds', round((percentile_cont(0.5) within group (order by seconds))::numeric)
      ) from first_response
    ),
    'satisfaction', (
      select jsonb_build_object(
        'sent', sent,
        'answered', answered,
        'avg_score', round(avg_score, 2)
      ) from survey
    ),
    'daily', coalesce(
      (select jsonb_agg(jsonb_build_object(
                'day', to_char(day, 'YYYY-MM-DD'), 'inbound', inbound, 'outbound', outbound
              ) order by day) from daily),
      '[]'::jsonb
    ),
    'per_clinic', coalesce(
      (select jsonb_agg(jsonb_build_object(
                'id', id,
                'name', name,
                'created_at', created_at,
                'people', people,
                'active_people', active_people,
                'channels', channels,
                'contacts', contacts,
                'conversations', conversations,
                'period_conversations', period_conversations,
                'messages', messages,
                'period_messages', period_messages,
                'last_message_at', last_message_at
              ) order by period_messages desc, name) from per_clinic),
      '[]'::jsonb
    )
  ) into v_result;

  return v_result;
end;
$$;

commit;
