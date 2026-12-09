-- =============================================================================
-- Catálogo: campos por segmento e plano
--
-- 1. products.attributes: campos extras do segmento da empresa (quartos, vagas,
--    ano, câmbio, tamanhos...). A lista de campos fica em
--    supabase/functions/_shared/catalogSegments.ts; o banco só garante que é um
--    objeto pequeno. Os valores entram na busca (search_text).
-- 2. catalog_save_product ganha p_attributes (null = não mexe nos campos).
-- 3. O Catálogo passa a ser recurso dos planos Profissional e Empresarial
--    (recurso "catalog"). Produtos já cadastrados no Essencial continuam no
--    banco; só não dá para criar novos.
--
-- Ordem de deploy: depois da 20261224000000 e ANTES das edge functions
-- (bot-engine) e do front.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Campos extras
-- -----------------------------------------------------------------------------
alter table public.products
  add column if not exists attributes jsonb not null default '{}'::jsonb;

alter table public.products
  drop constraint if exists products_attributes_valid,
  add constraint products_attributes_valid check (
    jsonb_typeof(attributes) = 'object' and pg_column_size(attributes) <= 8192
  );

-- Valores do objeto (e dos itens de listas) como texto, para a busca. Campos
-- que o cliente não vê (CEP do imóvel) ficam de fora: são os campos com
-- private em catalogSegments.ts.
create or replace function public.catalog_attributes_text(p_attributes jsonb)
returns text
language sql
immutable
parallel safe
set search_path = pg_catalog
as $$
  select coalesce(string_agg(v, ' '), '')
  from (
    select case jsonb_typeof(e.value)
             when 'array' then (select string_agg(i, ' ') from jsonb_array_elements_text(e.value) as i)
             else e.value #>> '{}'
           end as v
    from jsonb_each(coalesce(p_attributes, '{}'::jsonb)) as e
    where e.key <> 'cep'
  ) as vals;
$$;

-- A coluna gerada não muda de fórmula: sai e volta (é recalculada na hora)
alter table public.products drop column if exists search_text;
alter table public.products
  add column search_text text generated always as (
    public.catalog_normalize(
      name || ' ' || coalesce(description, '') || ' ' || public.catalog_attributes_text(attributes)
    )
  ) stored;

-- -----------------------------------------------------------------------------
-- 2. Salvar com os campos extras
-- -----------------------------------------------------------------------------
drop function if exists public.catalog_save_product(uuid, uuid, text, numeric, text, boolean, text[]);

create or replace function public.catalog_save_product(
  p_clinic_id uuid,
  p_id uuid,
  p_name text,
  p_price numeric,
  p_description text,
  p_active boolean,
  p_images text[],
  p_attributes jsonb default null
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
    insert into public.products (clinic_id, name, price, description, active, attributes)
    values (p_clinic_id, p_name, p_price, p_description, coalesce(p_active, true), coalesce(p_attributes, '{}'::jsonb))
    returning id into v_id;
  else
    update public.products
       set name = p_name,
           price = p_price,
           description = p_description,
           active = coalesce(p_active, true),
           attributes = coalesce(p_attributes, attributes)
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

revoke execute on function public.catalog_save_product(uuid, uuid, text, numeric, text, boolean, text[], jsonb) from public, anon;
grant execute on function public.catalog_save_product(uuid, uuid, text, numeric, text, boolean, text[], jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- 3. Plano
-- -----------------------------------------------------------------------------
update public.subscription_plans
   set features = array(
         select distinct f
         from unnest(features || array['catalog']) as f
         order by f
       )
 where code in ('profissional', 'empresarial');

-- Produto novo só com o Catálogo no plano (mesma trava dos outros recursos)
drop trigger if exists products_plan_check on public.products;
create trigger products_plan_check
  before insert on public.products
  for each row execute function public.enforce_plan_feature('catalog', 'O Catálogo não faz parte');

commit;
