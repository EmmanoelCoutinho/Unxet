-- =============================================================================
-- OLX: chat como canal da caixa de entrada
--
-- channel_type 'olx'    conversas do chat da OLX (só texto). O front antigo não
--                       conhece o canal: o cadastro na OLX só acontece com a
--                       chave OLX_CHAT_ENABLED, ligada depois do front novo.
-- olx_connections       escopos do login, código da URL de recebimento (o
--                       webhook da OLX não tem assinatura nem diz de qual
--                       conta é a mensagem: o código na URL identifica a
--                       empresa), situação do cadastro e setor das conversas.
-- olx_conversations     conversa ↔ chat da OLX e o anúncio (imóvel) de onde
--                       ela veio. Quem grava é a function olx-chat.
-- =============================================================================

-- Valor novo de enum fica fora da transação e não é usado neste arquivo
alter type public.channel_type add value if not exists 'olx';

begin;

alter table public.olx_connections
  add column if not exists scopes text
    check (scopes is null or char_length(scopes) <= 200),
  add column if not exists chat_webhook_key text
    check (chat_webhook_key is null or chat_webhook_key ~ '^[0-9a-f]{32}$'),
  add column if not exists chat_enabled_at timestamptz,
  add column if not exists chat_error text
    check (chat_error is null or char_length(chat_error) <= 300),
  add column if not exists chat_department_id uuid
    references public.departments (id) on delete set null;

create unique index if not exists olx_connections_chat_key_uidx
  on public.olx_connections (chat_webhook_key)
  where chat_webhook_key is not null;

-- O código da URL fica só com as functions (service role)
grant select (scopes, chat_enabled_at, chat_error, chat_department_id)
  on public.olx_connections to authenticated;

create table if not exists public.olx_conversations (
  conversation_id uuid primary key references public.conversations (id) on delete cascade,
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  chat_id text not null check (chat_id ~ '^[^\s]{1,200}$'),
  list_id text check (list_id is null or list_id ~ '^\d{1,20}$'),
  product_id uuid references public.products (id) on delete set null,
  ad_url text check (ad_url is null or (char_length(ad_url) <= 300 and ad_url ~* '^https?://([a-z0-9-]+\.)*olx\.com\.br/')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists olx_conversations_chat_idx on public.olx_conversations (clinic_id, chat_id);

alter table public.olx_conversations enable row level security;

revoke all on table public.olx_conversations from anon, authenticated;
grant select on table public.olx_conversations to authenticated;

-- Quem vê a conversa vê de qual anúncio ela veio
drop policy if exists "olx_conversations_select" on public.olx_conversations;
create policy "olx_conversations_select" on public.olx_conversations
  for select to authenticated
  using (public.can_access_conversation_id(conversation_id));

commit;
