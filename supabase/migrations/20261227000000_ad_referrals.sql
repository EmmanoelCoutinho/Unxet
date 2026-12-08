-- Origem do anúncio (fase 1 do rastreio de anúncios)
--
-- Quando o cliente chega por um anúncio da Meta, o webhook já traz de qual
-- anúncio ele veio:
--   * WhatsApp oficial: message.referral (anúncio "Enviar mensagem")
--   * Instagram e Messenger: referral no evento ou na mensagem (source = ADS)
--   * WhatsApp por QR (Evolution): contextInfo.externalAdReply com ctwaClid
-- Cada clique vira uma linha em ad_referrals. A conversa guarda o último
-- anúncio que trouxe o cliente, e o cartão do funil guarda o anúncio que
-- vale para ele (o último dos 30 dias antes de o cartão ser criado).
--
-- Ordem de deploy: esta migration antes das functions meta-webhook,
-- evolution-in, shared-in-config e meta-in (elas chamam ad_referral_record).
-- O front pode subir depois; sem ele os dados só ficam guardados.

create table if not exists public.ad_referrals (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  channel text not null check (channel in ('whatsapp', 'instagram', 'messenger')),
  provider text not null check (provider in ('meta', 'evolution')),
  -- Quem clicou: wa_id no WhatsApp, PSID/IGSID no Messenger e no Instagram.
  -- No Messenger/Instagram o aviso do anúncio pode chegar antes da mensagem:
  -- a linha fica sem conversa até a primeira mensagem dessa pessoa.
  external_user_id text,
  contact_id uuid references public.contacts (id) on delete set null,
  conversation_id uuid references public.conversations (id) on delete set null,
  -- Mensagem que trouxe o anúncio (evita gravar duas vezes no reenvio do webhook)
  provider_message_id text,
  ad_id text,
  source_type text,
  source_url text,
  headline text,
  body text,
  media_url text,
  -- Código do clique (Click to WhatsApp). Serve para avisar a Meta da venda depois.
  ctwa_clid text,
  created_at timestamptz not null default now()
);

create index if not exists ad_referrals_clinic_created_idx
  on public.ad_referrals (clinic_id, created_at desc);
create index if not exists ad_referrals_contact_idx
  on public.ad_referrals (contact_id, created_at desc)
  where contact_id is not null;
create index if not exists ad_referrals_conversation_idx
  on public.ad_referrals (conversation_id)
  where conversation_id is not null;
create index if not exists ad_referrals_pending_idx
  on public.ad_referrals (clinic_id, channel, external_user_id, created_at desc)
  where conversation_id is null;
create unique index if not exists ad_referrals_message_uidx
  on public.ad_referrals (clinic_id, provider_message_id)
  where provider_message_id is not null;

alter table public.ad_referrals enable row level security;
revoke all on public.ad_referrals from anon, authenticated;
grant select on public.ad_referrals to authenticated;

drop policy if exists ad_referrals_select on public.ad_referrals;
create policy ad_referrals_select on public.ad_referrals
  for select to authenticated
  using (public.is_clinic_member(clinic_id));

alter table public.conversations
  add column if not exists ad_referral_id uuid references public.ad_referrals (id) on delete set null;

alter table public.deals
  add column if not exists ad_referral_id uuid references public.ad_referrals (id) on delete set null;

create index if not exists deals_ad_referral_idx
  on public.deals (ad_referral_id)
  where ad_referral_id is not null;
create index if not exists conversations_ad_referral_idx
  on public.conversations (ad_referral_id)
  where ad_referral_id is not null;

-- ---------------------------------------------------------------------------
-- Cartão do funil: herda o anúncio do contato (últimos 30 dias) e não aceita
-- anúncio de outra empresa.
-- ---------------------------------------------------------------------------
create or replace function public.deals_set_ad_referral()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.ad_referral_id is not null then
    if not exists (
      select 1 from public.ad_referrals r
      where r.id = new.ad_referral_id and r.clinic_id = new.clinic_id
    ) then
      -- Anúncio de outra empresa: mantém o que o cartão já tinha
      new.ad_referral_id := case when tg_op = 'UPDATE' then old.ad_referral_id else null end;
    end if;
  end if;

  if tg_op = 'INSERT' and new.ad_referral_id is null and new.contact_id is not null then
    select r.id into new.ad_referral_id
    from public.ad_referrals r
    where r.clinic_id = new.clinic_id
      and r.contact_id = new.contact_id
      and r.created_at > now() - interval '30 days'
    order by r.created_at desc
    limit 1;
  end if;

  return new;
end;
$$;

revoke execute on function public.deals_set_ad_referral() from public, anon, authenticated;

drop trigger if exists deals_set_ad_referral on public.deals;
create trigger deals_set_ad_referral
  before insert or update of ad_referral_id on public.deals
  for each row execute function public.deals_set_ad_referral();

-- ---------------------------------------------------------------------------
-- Grava o anúncio que trouxe a mensagem (chamada pelas functions de entrada).
-- Sem p_referral, procura um anúncio que chegou antes, sozinho, para essa
-- pessoa nas últimas 24 horas (Messenger/Instagram) e o liga à conversa.
-- ---------------------------------------------------------------------------
create or replace function public.ad_referral_record(
  p_clinic_id uuid,
  p_channel text,
  p_provider text,
  p_external_user_id text,
  p_contact_id uuid,
  p_conversation_id uuid,
  p_provider_message_id text,
  p_referral jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_ref jsonb := coalesce(p_referral, '{}'::jsonb);
  v_has_ref boolean;
begin
  v_has_ref := coalesce(
    nullif(btrim(v_ref ->> 'adId'), ''),
    nullif(btrim(v_ref ->> 'sourceUrl'), ''),
    nullif(btrim(v_ref ->> 'headline'), ''),
    nullif(btrim(v_ref ->> 'ctwaClid'), '')
  ) is not null;

  if v_has_ref then
    insert into public.ad_referrals (
      clinic_id, channel, provider, external_user_id, contact_id, conversation_id,
      provider_message_id, ad_id, source_type, source_url, headline, body, media_url, ctwa_clid
    ) values (
      p_clinic_id, p_channel, p_provider,
      left(nullif(btrim(p_external_user_id), ''), 200),
      p_contact_id, p_conversation_id,
      left(nullif(btrim(p_provider_message_id), ''), 300),
      left(nullif(btrim(v_ref ->> 'adId'), ''), 100),
      left(nullif(btrim(v_ref ->> 'sourceType'), ''), 40),
      left(nullif(btrim(v_ref ->> 'sourceUrl'), ''), 1000),
      left(nullif(btrim(v_ref ->> 'headline'), ''), 300),
      left(nullif(btrim(v_ref ->> 'body'), ''), 1000),
      left(nullif(btrim(v_ref ->> 'mediaUrl'), ''), 1000),
      left(nullif(btrim(v_ref ->> 'ctwaClid'), ''), 300)
    )
    on conflict (clinic_id, provider_message_id) where provider_message_id is not null
    do nothing
    returning id into v_id;

    if v_id is null then
      -- Reenvio do mesmo webhook: já gravado
      return null;
    end if;

    -- Aviso do mesmo clique que chegou antes, sozinho: passa a ser da mesma
    -- pessoa e conversa (senão o relatório conta o lead duas vezes)
    if p_conversation_id is not null and nullif(btrim(p_external_user_id), '') is not null then
      update public.ad_referrals
         set contact_id = coalesce(contact_id, p_contact_id),
             conversation_id = p_conversation_id
       where clinic_id = p_clinic_id
         and channel = p_channel
         and external_user_id = btrim(p_external_user_id)
         and conversation_id is null
         and created_at > now() - interval '24 hours';
    end if;
  elsif p_conversation_id is not null and nullif(btrim(p_external_user_id), '') is not null then
    select r.id into v_id
    from public.ad_referrals r
    where r.clinic_id = p_clinic_id
      and r.channel = p_channel
      and r.external_user_id = btrim(p_external_user_id)
      and r.conversation_id is null
      and r.created_at > now() - interval '24 hours'
    order by r.created_at desc
    limit 1;

    if v_id is null then
      return null;
    end if;

    update public.ad_referrals
       set contact_id = coalesce(contact_id, p_contact_id),
           conversation_id = p_conversation_id
     where id = v_id;
  else
    return null;
  end if;

  if p_conversation_id is not null then
    update public.conversations
       set ad_referral_id = v_id
     where id = p_conversation_id
       and clinic_id = p_clinic_id;
  end if;

  -- Cartão aberto há pouco (bot ou IA criou antes de o anúncio chegar)
  if p_contact_id is not null then
    update public.deals
       set ad_referral_id = v_id
     where clinic_id = p_clinic_id
       and contact_id = p_contact_id
       and ad_referral_id is null
       and status = 'open'
       and created_at > now() - interval '1 day';
  end if;

  return v_id;
end;
$$;

revoke execute on function public.ad_referral_record(uuid, text, text, text, uuid, uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.ad_referral_record(uuid, text, text, text, uuid, uuid, text, jsonb)
  to service_role;

-- ---------------------------------------------------------------------------
-- Relatório: leads e vendas por anúncio no período
-- ---------------------------------------------------------------------------
create or replace function public.ad_report(
  p_clinic_id uuid,
  p_start timestamptz,
  p_end timestamptz
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  if auth.uid() is null or not public.has_clinic_permission(p_clinic_id, 'reports.view') then
    raise exception 'Não autorizado';
  end if;

  if not public.clinic_has_feature(p_clinic_id, 'analytics') then
    raise exception 'Recurso fora do plano';
  end if;

  if p_start is null or p_end is null or p_end <= p_start then
    raise exception 'Período inválido';
  end if;

  if p_end - p_start > interval '400 days' then
    raise exception 'Período máximo de 400 dias';
  end if;

  with refs as materialized (
    select
      r.*,
      coalesce(r.ad_id, r.source_url, r.headline, 'sem-identificacao') as ad_key
    from public.ad_referrals r
    where r.clinic_id = p_clinic_id
  ),
  leads as (
    select
      r.ad_key,
      count(distinct coalesce(r.contact_id::text, r.channel || ':' || r.external_user_id)) as leads
    from refs r
    where r.created_at >= p_start and r.created_at < p_end
    group by r.ad_key
  ),
  deal_stats as (
    select
      r.ad_key,
      count(*) as deals,
      count(*) filter (where d.status = 'won') as won,
      count(*) filter (where d.status = 'lost') as lost,
      coalesce(sum(d.value) filter (where d.status = 'won'), 0) as won_value
    from public.deals d
    join refs r on r.id = d.ad_referral_id
    where d.clinic_id = p_clinic_id
      and d.created_at >= p_start and d.created_at < p_end
    group by r.ad_key
  ),
  info as (
    select distinct on (r.ad_key)
      r.ad_key, r.ad_id, r.headline, r.source_url, r.media_url, r.source_type
    from refs r
    order by r.ad_key, r.created_at desc
  ),
  channels as (
    select r.ad_key, array_agg(distinct r.channel order by r.channel) as channels
    from refs r
    where r.created_at >= p_start and r.created_at < p_end
    group by r.ad_key
  ),
  ad_rows as (
    select
      i.ad_key,
      i.ad_id,
      i.headline,
      i.source_url,
      i.media_url,
      i.source_type,
      coalesce(c.channels, array[]::text[]) as channels,
      coalesce(l.leads, 0) as leads,
      coalesce(s.deals, 0) as deals,
      coalesce(s.won, 0) as won,
      coalesce(s.lost, 0) as lost,
      coalesce(s.won_value, 0) as won_value
    from info i
    left join leads l on l.ad_key = i.ad_key
    left join deal_stats s on s.ad_key = i.ad_key
    left join channels c on c.ad_key = i.ad_key
    where coalesce(l.leads, 0) > 0 or coalesce(s.deals, 0) > 0
  )
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'leads', coalesce(sum(leads), 0),
      'deals', coalesce(sum(deals), 0),
      'won', coalesce(sum(won), 0),
      'lost', coalesce(sum(lost), 0),
      'wonValue', coalesce(sum(won_value), 0)
    ),
    'ads', coalesce(
      jsonb_agg(
        jsonb_build_object(
          'key', ad_key,
          'adId', ad_id,
          'headline', headline,
          'sourceUrl', source_url,
          'mediaUrl', media_url,
          'sourceType', source_type,
          'channels', to_jsonb(channels),
          'leads', leads,
          'deals', deals,
          'won', won,
          'lost', lost,
          'wonValue', won_value
        )
        order by won_value desc, leads desc
      ),
      '[]'::jsonb
    )
  )
  into v_result
  from ad_rows;

  return v_result;
end;
$$;

revoke execute on function public.ad_report(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.ad_report(uuid, timestamptz, timestamptz) to authenticated;
