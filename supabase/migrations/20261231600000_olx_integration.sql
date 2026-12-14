-- =============================================================================
-- OLX: conta conectada e anúncios dos imóveis do Catálogo
--
-- olx_connections   conta da OLX de cada empresa (login OAuth em Integrações).
--                   O access_token da OLX não expira e não tem renovação; só
--                   as functions (service role) leem essa coluna.
-- olx_oauth_states  código de uso único do login (10 min), ligando a volta da
--                   OLX à pessoa e à empresa que começaram o login.
-- olx_listings      um anúncio por imóvel: id enviado à OLX, situação, link e
--                   o último erro. Quem grava é a function olx-ads.
--
-- Excluir um imóvel que ainda está na OLX é recusado: o anúncio continuaria
-- no ar sem ninguém para retirar. Apagar a empresa inteira apaga tudo.
-- =============================================================================

begin;

create table if not exists public.olx_connections (
  clinic_id uuid primary key references public.clinics (id) on delete cascade,
  access_token text not null check (char_length(access_token) between 8 and 512),
  user_name text check (user_name is null or char_length(user_name) <= 200),
  user_email text check (user_email is null or char_length(user_email) <= 254),
  connected_by uuid references auth.users (id) on delete set null,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.olx_connections enable row level security;

revoke all on table public.olx_connections from anon, authenticated;
-- Sem access_token: o navegador só vê qual conta está ligada
grant select (clinic_id, user_name, user_email, connected_by, connected_at, updated_at)
  on public.olx_connections to authenticated;

drop policy if exists "olx_connections_select" on public.olx_connections;
create policy "olx_connections_select" on public.olx_connections
  for select to authenticated
  using (public.has_clinic_permission(clinic_id, 'catalog.manage'));

create table if not exists public.olx_oauth_states (
  state text primary key check (state ~ '^[0-9a-f]{64}$'),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists olx_oauth_states_expires_idx on public.olx_oauth_states (expires_at);

alter table public.olx_oauth_states enable row level security;
revoke all on table public.olx_oauth_states from anon, authenticated;

-- Id do anúncio na OLX: letras, números, _ { } - e até 19 caracteres
create sequence if not exists public.olx_ad_id_seq;
revoke all on sequence public.olx_ad_id_seq from anon, authenticated;

create table if not exists public.olx_listings (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  product_id uuid not null,
  ad_id text not null default ('UX' || nextval('public.olx_ad_id_seq')::text)
    check (ad_id ~ '^[A-Za-z0-9_{}-]{1,19}$'),
  -- sending: enviado, aguardando a OLX; published: no ar; refused: a OLX recusou;
  -- removing: retirada pedida; removed: retirado; error: o envio falhou
  status text not null default 'sending'
    check (status in ('sending', 'published', 'refused', 'removing', 'removed', 'error')),
  list_id text check (list_id is null or list_id ~ '^\d{1,20}$'),
  url text check (url is null or (char_length(url) <= 300 and url ~* '^https?://([a-z0-9-]+\.)*olx\.com\.br/')),
  import_token text check (import_token is null or import_token ~ '^[A-Za-z0-9_-]{1,100}$'),
  last_error text check (last_error is null or char_length(last_error) <= 500),
  last_sent_at timestamptz,
  last_checked_at timestamptz,
  sent_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint olx_listings_product_uk unique (product_id),
  constraint olx_listings_ad_uk unique (clinic_id, ad_id),
  -- Imóvel e anúncio sempre da mesma empresa
  constraint olx_listings_product_fk foreign key (product_id, clinic_id)
    references public.products (id, clinic_id) on delete cascade
);

create index if not exists olx_listings_clinic_idx on public.olx_listings (clinic_id, updated_at desc);

alter table public.olx_listings enable row level security;

revoke all on table public.olx_listings from anon, authenticated;
grant select on table public.olx_listings to authenticated;

drop policy if exists "olx_listings_select" on public.olx_listings;
create policy "olx_listings_select" on public.olx_listings
  for select to authenticated
  using (public.has_clinic_permission(clinic_id, 'catalog.manage'));

-- -----------------------------------------------------------------------------
-- Excluir imóvel com anúncio na OLX: pede para retirar antes. Quando a
-- exclusão vem em cascata (apagar a empresa), deixa passar.
-- -----------------------------------------------------------------------------
create or replace function public.products_block_delete_with_olx_ad()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if pg_trigger_depth() = 1 and exists (
    select 1 from public.olx_listings l
    where l.product_id = old.id
      and l.status in ('sending', 'published', 'removing')
  ) then
    raise exception 'Não foi possível excluir: o imóvel ainda está anunciado na OLX. Retire o anúncio da OLX antes de excluir.'
      using errcode = 'P0001';
  end if;
  return old;
end;
$$;

revoke all on function public.products_block_delete_with_olx_ad() from public, anon, authenticated;

drop trigger if exists products_block_delete_with_olx_ad on public.products;
create trigger products_block_delete_with_olx_ad
  before delete on public.products
  for each row execute function public.products_block_delete_with_olx_ad();

commit;
