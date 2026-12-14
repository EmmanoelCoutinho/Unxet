-- =============================================================================
-- Instagram: números dos stories
--
-- A Meta só devolve os números de um story nas 24 h em que ele está no ar.
-- A function instagram-stories-sync (de hora em hora, e na hora em que alguém
-- abre a aba Stories) guarda a última leitura de cada story aqui, com uma cópia
-- da imagem no bucket privado whatsapp-media (<empresa>/instagram-stories/...),
-- porque o link da Meta expira.
--
-- Só a service role grava. O app lê pela function instagram-content.
-- =============================================================================

begin;

create table if not exists public.instagram_story_insights (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  story_id text not null check (story_id ~ '^\d{1,30}$'),
  media_type text,
  permalink text,
  image_path text,
  posted_at timestamptz not null,
  -- Números da última leitura (null = a Meta não informou; abaixo de 5 ela não informa)
  reach integer,
  views integer,
  replies integer,
  shares integer,
  total_interactions integer,
  follows integer,
  profile_visits integer,
  taps_forward integer,
  taps_back integer,
  exits integer,
  swipes_forward integer,
  last_read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (clinic_id, story_id)
);

create index if not exists instagram_story_insights_clinic_posted_idx
  on public.instagram_story_insights (clinic_id, posted_at desc);

alter table public.instagram_story_insights enable row level security;

revoke all on table public.instagram_story_insights from anon, authenticated;
grant select on table public.instagram_story_insights to authenticated;

drop policy if exists "instagram_story_insights_select" on public.instagram_story_insights;
create policy "instagram_story_insights_select" on public.instagram_story_insights
  for select to authenticated
  using (public.has_clinic_permission(clinic_id, 'catalog.manage'));

commit;

-- -----------------------------------------------------------------------------
-- De hora em hora (minuto 20), só quando alguma empresa tem Instagram
-- conectado. Reagendar com o mesmo nome substitui o job.
-- -----------------------------------------------------------------------------
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.unschedule('instagram-stories-sync')
 where exists (select 1 from cron.job where jobname = 'instagram-stories-sync');

select cron.schedule(
  'instagram-stories-sync',
  '20 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/instagram-stories-sync',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-internal-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'internal_bot_secret')
    ),
    body := '{}'::jsonb,
    -- A function leva até ~2 min; sem isso o pg_net registra timeout em 5 s
    timeout_milliseconds := 150000
  )
  where exists (
    select 1
    from public.channel_connections c
    where c.provider = 'meta'
      and c.channel = 'instagram'
      and c.status = 'connected'
      and c.archived_at is null
  );
  $$
);
