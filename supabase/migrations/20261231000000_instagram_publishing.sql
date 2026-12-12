-- =============================================================================
-- Post do Instagram (etapa 3): publicar pelo Unxet
--
-- A function instagram-publish publica pela API da Meta e grava a peça com a
-- ação "publish", o id do post e o link (com service role: o app continua sem
-- poder preencher instagram_media_id nem published_at).
-- =============================================================================

begin;

alter table public.instagram_post_drafts
  drop constraint if exists instagram_post_drafts_action_check,
  add constraint instagram_post_drafts_action_check
    check (action in ('share', 'download', 'copy', 'publish'));

alter table public.instagram_post_drafts
  add column if not exists permalink text;

-- Post publicado tem id e data; as outras ações, nenhum dos dois
alter table public.instagram_post_drafts
  drop constraint if exists instagram_post_drafts_publish_check,
  add constraint instagram_post_drafts_publish_check
    check (
      (action = 'publish') = (instagram_media_id is not null and published_at is not null)
    );

create index if not exists instagram_post_drafts_media_idx
  on public.instagram_post_drafts (clinic_id, instagram_media_id)
  where instagram_media_id is not null;

commit;
