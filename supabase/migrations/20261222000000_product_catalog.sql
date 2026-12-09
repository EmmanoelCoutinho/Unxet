-- =============================================================================
-- Catálogo de produtos
--
--   products        nome, preço (vazio = sob consulta), descrição, ativo
--   product_images  até 10 fotos por produto, na ordem; a primeira é a capa.
--                   Guarda o caminho no bucket privado whatsapp-media
--                   (<empresa>/products/...), não a URL.
--
-- Quem pode: todos da empresa veem; cadastrar, editar e apagar exige a
-- permissão nova catalog.manage (administrador sempre tem). Produto e fotos são
-- salvos juntos por catalog_save_product (tudo ou nada).
--
-- Apagar o produto ou a foto não apaga o arquivo do Storage: ele pode já ter
-- sido enviado em conversas.
--
-- Bot: bot_nodes.node_type 'catalog' (etapa que lista os produtos) e
-- bot_nodes.ai_catalog_enabled (a IA consulta e envia). catalog_state da sessão
-- guarda a última lista enviada, para o cliente responder com o número.
--
-- Era a 20261215000000 (a develop tem essa versão gravada para ela).
-- Versões 20261215 a 20261223: a produção e a develop gravaram migrations
-- diferentes nas versões 20261215, 20261216 e 20261217 (hotfixes da main x
-- features da develop). O CLI compara só a versão, então as da main ganharam
-- cópias em 20261218 a 20261220 (para rodarem também na develop) e as da
-- develop foram para 20261221 (MFA do painel), 20261222 (catálogo) e
-- 20261223 (memória da IA). Todas podem rodar de novo sem efeito.
--
-- Ordem de deploy: aplique ANTES das edge functions (media-urls, bot-engine,
-- bot-sender-whatsapp) e do front.
-- =============================================================================

-- Fora da transação: o valor novo só pode ser usado depois de confirmado
alter type public.bot_node_type add value if not exists 'catalog';

begin;

-- -----------------------------------------------------------------------------
-- 1. Permissão nova no catálogo (mesma lista de src/modules/roles/permissions.ts,
--    com a pix.manage da 20261215000000_pix_keys)
-- -----------------------------------------------------------------------------
create or replace function public.clinic_permission_catalog()
returns text[]
language sql
immutable
as $$
  select array[
    'conversations.all',
    'dashboard.view',
    'quick_messages.manage',
    'tags.manage',
    'file_library.manage',
    'contacts.block',
    'messages.delete',
    'pix.manage',
    'contacts.view',
    'leads.all',
    'campaigns.all',
    'meta_templates.create',
    'catalog.manage',
    'agenda.manage',
    'bots.manage',
    'ai.manage',
    'reports.view'
  ]::text[];
$$;

-- -----------------------------------------------------------------------------
-- 2. Tabelas
-- -----------------------------------------------------------------------------
-- Busca sem acento e sem diferença de maiúscula. Mesma regra de normalizeSearch
-- em _shared/catalog.ts e src/modules/catalog/utils/catalog.ts.
create or replace function public.catalog_normalize(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = pg_catalog
as $$
  select btrim(regexp_replace(
    -- Separa a letra do acento e tira o acento, como o normalize("NFD") do JS
    lower(regexp_replace(normalize(coalesce(p_text, ''), NFD), U&'[\0300-\036F]', '', 'g')),
    '[^a-z0-9]+', ' ', 'g'
  ));
$$;

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  -- Vazio = "Sob consulta"
  price numeric(12, 2) check (price is null or price >= 0),
  -- Cabe na legenda da foto (limite do WhatsApp: 1024) com nome e preço
  description text check (description is null or char_length(description) <= 700),
  active boolean not null default true,
  search_text text generated always as (
    public.catalog_normalize(name || ' ' || coalesce(description, ''))
  ) stored,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_id_clinic_uk unique (id, clinic_id)
);

create index if not exists products_clinic_name_idx
  on public.products (clinic_id, name, id);

create table if not exists public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null,
  clinic_id uuid not null,
  storage_path text not null,
  -- 0 = capa; a faixa limita a 10 fotos por produto
  position smallint not null check (position between 0 and 9),
  created_at timestamptz not null default now(),
  constraint product_images_position_uk unique (product_id, position),
  -- Produto e foto sempre da mesma empresa
  constraint product_images_product_fk foreign key (product_id, clinic_id)
    references public.products (id, clinic_id) on delete cascade,
  -- Só a pasta de produtos da própria empresa: sem isso, dava para registrar
  -- aqui um arquivo de conversa e enxergá-lo pelo media-urls
  constraint product_images_path_valid check (
    storage_path ~ ('^' || clinic_id::text || '/products/[A-Za-z0-9_-]+\.(jpg|jpeg|png)$')
  )
);

-- media-urls procura o caminho para liberar o link assinado
create index if not exists product_images_path_idx
  on public.product_images using hash (storage_path);

create or replace function public.products_before_write()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.name := btrim(new.name);
  new.description := nullif(btrim(coalesce(new.description, '')), '');
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  else
    -- Empresa e autor não mudam depois de criado. created_by pode zerar quando
    -- o usuário é apagado (on delete set null).
    new.clinic_id := old.clinic_id;
    if new.created_by is not null then
      new.created_by := old.created_by;
    end if;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

revoke execute on function public.products_before_write() from public, anon, authenticated;

drop trigger if exists products_before_write on public.products;
create trigger products_before_write
  before insert or update on public.products
  for each row execute function public.products_before_write();

-- -----------------------------------------------------------------------------
-- 3. Acesso
-- -----------------------------------------------------------------------------
alter table public.products enable row level security;
alter table public.product_images enable row level security;

revoke all on public.products from anon, authenticated;
revoke all on public.product_images from anon, authenticated;
grant select, insert, update, delete on public.products to authenticated;
grant select, insert, update, delete on public.product_images to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['products', 'product_images']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.is_clinic_member(clinic_id))',
      t || '_select', t
    );
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format(
      'create policy %I on public.%I for all to authenticated '
      'using (public.has_clinic_permission(clinic_id, ''catalog.manage'')) '
      'with check (public.has_clinic_permission(clinic_id, ''catalog.manage''))',
      t || '_write', t
    );
  end loop;
end $$;

-- Salva o produto e troca as fotos de uma vez. Roda com o acesso de quem chama
-- (as regras acima valem). p_images: caminhos na ordem, a primeira é a capa.
create or replace function public.catalog_save_product(
  p_clinic_id uuid,
  p_id uuid,
  p_name text,
  p_price numeric,
  p_description text,
  p_active boolean,
  p_images text[]
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  if coalesce(array_length(p_images, 1), 0) > 10 then
    raise exception 'Cada produto pode ter até 10 fotos.' using errcode = 'P0001';
  end if;

  if p_id is null then
    insert into public.products (clinic_id, name, price, description, active)
    values (p_clinic_id, p_name, p_price, p_description, coalesce(p_active, true))
    returning id into v_id;
  else
    update public.products
       set name = p_name,
           price = p_price,
           description = p_description,
           active = coalesce(p_active, true)
     where id = p_id and clinic_id = p_clinic_id
    returning id into v_id;
    if v_id is null then
      raise exception 'Produto não encontrado nesta empresa.' using errcode = 'P0001';
    end if;
    delete from public.product_images where product_id = v_id;
  end if;

  insert into public.product_images (product_id, clinic_id, storage_path, position)
  select v_id, p_clinic_id, i.path, (i.ord - 1)::smallint
    from unnest(coalesce(p_images, '{}'::text[])) with ordinality as i(path, ord);

  return v_id;
end;
$$;

revoke execute on function public.catalog_save_product(uuid, uuid, text, numeric, text, boolean, text[]) from public, anon;
grant execute on function public.catalog_save_product(uuid, uuid, text, numeric, text, boolean, text[]) to authenticated;

-- -----------------------------------------------------------------------------
-- 4. Bot
-- -----------------------------------------------------------------------------
-- Etapa de IA: pode consultar o catálogo e mandar fotos?
alter table public.bot_nodes
  add column if not exists ai_catalog_enabled boolean not null default false;

-- Última lista do catálogo enviada ao cliente (escolha pelo número no QR Code)
alter table public.conversation_bot_sessions
  add column if not exists catalog_state jsonb;

commit;
