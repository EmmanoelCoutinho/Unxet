-- =============================================================================
-- Post do Instagram (etapa 1): o Unxet prepara, o corretor publica
--
-- 1. products.code: número do produto na empresa (1, 2, 3...). Sai na legenda
--    do post ("Cód. 12") para ligar comentários ao imóvel nas próximas etapas.
--    Preenchido sozinho na criação e fixo depois; os produtos que já existem
--    ganham número pela ordem de cadastro.
-- 2. instagram_post_drafts: cada peça usada (compartilhada, baixada ou com a
--    legenda copiada). Guarda formato, legenda e fotos para ligar métricas
--    quando a publicação passar pela API. Quem tem catalog.manage lê e grava
--    as da própria empresa.
-- 3. catalog_post_context: nome, telefone e segmento da empresa para a
--    legenda. A linha inteira de clinics continua só do admin.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Código do produto
-- -----------------------------------------------------------------------------
alter table public.products
  add column if not exists code integer;

with numbered as (
  select id, row_number() over (partition by clinic_id order by created_at, id) as n
    from public.products
   where code is null
)
update public.products p
   set code = numbered.n + coalesce((
         select max(code) from public.products q where q.clinic_id = p.clinic_id
       ), 0)
  from numbered
 where p.id = numbered.id;

alter table public.products
  alter column code set not null,
  drop constraint if exists products_code_positive,
  add constraint products_code_positive check (code > 0);

create unique index if not exists products_clinic_code_uk
  on public.products (clinic_id, code);

-- Último número dado em cada empresa. Número de produto apagado não volta:
-- o "Cód. 12" de um post antigo nunca aponta para outro imóvel.
-- Só o trigger mexe aqui (sem grants para o app).
create table if not exists public.product_code_counters (
  clinic_id uuid primary key references public.clinics(id) on delete cascade,
  last_code integer not null default 0
);

alter table public.product_code_counters enable row level security;
revoke all on table public.product_code_counters from public, anon, authenticated;

insert into public.product_code_counters (clinic_id, last_code)
select clinic_id, max(code)
  from public.products
 group by clinic_id
on conflict (clinic_id) do update
   set last_code = greatest(product_code_counters.last_code, excluded.last_code);

create or replace function public.products_assign_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- O número não muda depois de criado (só ganha outro se mudar de empresa)
  if tg_op = 'UPDATE' and new.clinic_id = old.clinic_id then
    new.code := old.code;
    return new;
  end if;

  -- A linha do contador fica travada até o fim da transação: dois cadastros
  -- ao mesmo tempo na mesma empresa não repetem número
  insert into public.product_code_counters as c (clinic_id, last_code)
  values (new.clinic_id, 1)
  on conflict (clinic_id) do update set last_code = c.last_code + 1
  returning last_code into new.code;
  return new;
end;
$$;

revoke execute on function public.products_assign_code() from public, anon, authenticated;

drop trigger if exists products_assign_code on public.products;
create trigger products_assign_code
  before insert or update of code, clinic_id on public.products
  for each row execute function public.products_assign_code();

-- -----------------------------------------------------------------------------
-- 2. Peças geradas
-- -----------------------------------------------------------------------------
create table if not exists public.instagram_post_drafts (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics (id) on delete cascade,
  product_id uuid not null,
  -- 4x5 = fotos ajustadas (1080x1350); original = como foram cadastradas
  format text not null check (format in ('4x5', 'original')),
  caption text not null check (char_length(caption) between 1 and 2200),
  photos text[] not null check (cardinality(photos) between 1 and 10),
  ai_rewritten boolean not null default false,
  action text not null check (action in ('share', 'download', 'copy')),
  -- Próximas etapas (publicação pela API e métricas)
  instagram_media_id text,
  published_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint instagram_post_drafts_product_fk
    foreign key (product_id, clinic_id)
    references public.products (id, clinic_id) on delete cascade
);

create index if not exists instagram_post_drafts_clinic_product_idx
  on public.instagram_post_drafts (clinic_id, product_id, created_at desc);

alter table public.instagram_post_drafts enable row level security;

revoke all on table public.instagram_post_drafts from anon, authenticated;
grant select, insert on table public.instagram_post_drafts to authenticated;

drop policy if exists "instagram_post_drafts_select" on public.instagram_post_drafts;
create policy "instagram_post_drafts_select" on public.instagram_post_drafts
  for select to authenticated
  using (public.has_clinic_permission(clinic_id, 'catalog.manage'));

drop policy if exists "instagram_post_drafts_insert" on public.instagram_post_drafts;
create policy "instagram_post_drafts_insert" on public.instagram_post_drafts
  for insert to authenticated
  with check (
    public.has_clinic_permission(clinic_id, 'catalog.manage')
    and created_by = auth.uid()
    and instagram_media_id is null
    and published_at is null
    -- Só fotos do próprio produto
    and photos <@ coalesce((
      select array_agg(i.storage_path)
        from public.product_images i
       where i.product_id = instagram_post_drafts.product_id
    ), '{}'::text[])
  );

-- Mesma trava de plano do Catálogo
drop trigger if exists instagram_post_drafts_plan_check on public.instagram_post_drafts;
create trigger instagram_post_drafts_plan_check
  before insert on public.instagram_post_drafts
  for each row execute function public.enforce_plan_feature('catalog', 'O Catálogo não faz parte');

-- -----------------------------------------------------------------------------
-- 3. Dados da empresa para a legenda
-- -----------------------------------------------------------------------------
create or replace function public.catalog_post_context(p_clinic_id uuid)
returns table (name text, phone text, segment text)
language sql
stable
security definer
set search_path = public
as $$
  select c.name, c.phone, c.segment
    from public.clinics c
   where c.id = p_clinic_id
     and public.has_clinic_permission(p_clinic_id, 'catalog.manage');
$$;

revoke execute on function public.catalog_post_context(uuid) from public, anon;
grant execute on function public.catalog_post_context(uuid) to authenticated;

commit;
