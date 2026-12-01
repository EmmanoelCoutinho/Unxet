-- =============================================================================
-- IA no funil de vendas e atendimento realizado como venda ganha
--
-- - Etapa de IA ganha "pode colocar o cliente no funil" (ai_funnel_enabled).
-- - Negociação ganha as origens 'ai' (criada pela IA) e 'agenda' (criada
--   quando o atendimento foi marcado como realizado).
-- - Agendamento guarda a negociação dele (deal_id).
-- - Agendamento marcado como "Atendido" (completed) leva a negociação para a
--   primeira etapa de ganho do funil: a do agendamento, senão a aberta mais
--   recente do cliente, senão uma nova já ganha. Só para empresa com o funil
--   no plano; uma falha aqui nunca impede de marcar o atendimento.
--
-- Ordem de deploy: esta migration, depois as functions (bot-engine), depois o
-- front. O front antigo não usa nada daqui.
-- =============================================================================

begin;

-- 1. Etapa de IA: pode pôr o cliente no funil?
alter table public.bot_nodes
  add column if not exists ai_funnel_enabled boolean not null default false;

-- 2. Origens novas da negociação
alter table public.deals drop constraint if exists deals_source_check;
alter table public.deals add constraint deals_source_check
  check (source in ('manual', 'conversation', 'campaign', 'ai', 'agenda'));

-- 3. Negociação do agendamento
alter table public.appointments
  add column if not exists deal_id uuid references public.deals (id) on delete set null;

create index if not exists appointments_deal_idx
  on public.appointments (deal_id) where deal_id is not null;

-- 4. Atendido = ganho no funil
create or replace function public.appointments_deal_won()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deal_id uuid;
  v_deal_status text;
  v_pipeline_id uuid;
  v_won_stage_id uuid;
  v_service_name text;
  v_service_price numeric;
begin
  if new.status <> 'completed' or old.status = 'completed' then
    return new;
  end if;
  if not public.clinic_has_feature(new.clinic_id, 'scheduled_messages') then
    return new;
  end if;

  select sv.name, sv.price into v_service_name, v_service_price
    from public.agenda_services sv
   where sv.id = new.service_id;

  -- Negociação do agendamento; sem ela, a aberta mais recente do cliente
  if new.deal_id is not null then
    select d.id, d.status, d.pipeline_id into v_deal_id, v_deal_status, v_pipeline_id
      from public.deals d
     where d.id = new.deal_id and d.clinic_id = new.clinic_id;
    -- Já ganha ou perdida: não mexe
    if v_deal_id is not null and v_deal_status <> 'open' then
      return new;
    end if;
  end if;
  if v_deal_id is null then
    select d.id, d.pipeline_id into v_deal_id, v_pipeline_id
      from public.deals d
     where d.clinic_id = new.clinic_id
       and d.contact_id = new.contact_id
       and d.status = 'open'
     order by d.created_at desc
     limit 1;
  end if;

  if v_pipeline_id is null then
    select p.id into v_pipeline_id
      from public.pipelines p
     where p.clinic_id = new.clinic_id
     order by p.position, p.created_at
     limit 1;
  end if;
  if v_pipeline_id is null then
    return new;
  end if;

  select s.id into v_won_stage_id
    from public.pipeline_stages s
   where s.pipeline_id = v_pipeline_id and s.kind = 'won'
   order by s.position
   limit 1;
  if v_won_stage_id is null then
    return new;
  end if;

  if v_deal_id is not null then
    update public.deals
       set stage_id = v_won_stage_id,
           position = -extract(epoch from now()),
           value = coalesce(value, v_service_price)
     where id = v_deal_id;
  else
    insert into public.deals (
      clinic_id, pipeline_id, stage_id, contact_id, title, value, source,
      source_conversation_id, position
    )
    values (
      new.clinic_id, v_pipeline_id, v_won_stage_id, new.contact_id,
      left(coalesce(nullif(btrim(v_service_name), ''), 'Atendimento'), 120),
      v_service_price, 'agenda', new.conversation_id, -extract(epoch from now())
    )
    returning id into v_deal_id;
  end if;

  new.deal_id := v_deal_id;
  return new;
exception when others then
  -- O atendimento é marcado mesmo se o funil falhar
  raise warning 'appointments_deal_won: %', sqlerrm;
  return new;
end;
$$;

revoke execute on function public.appointments_deal_won() from public, anon, authenticated;

drop trigger if exists appointments_deal_won on public.appointments;
create trigger appointments_deal_won
  before update of status on public.appointments
  for each row execute function public.appointments_deal_won();

commit;
