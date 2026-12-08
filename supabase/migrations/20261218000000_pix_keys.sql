-- =============================================================================
-- Chaves Pix da empresa
--
-- Cadastradas uma vez e enviadas pelo anexo da conversa (opção Pix). A
-- mensagem sai como texto "Chave Pix (Tipo): chave" + nome do recebedor, que a
-- bolha já reconhece para mostrar "Copiar chave Pix".
--
-- Todos da empresa veem e enviam. Cadastrar e apagar exige a permissão nova
-- pix.manage (administrador sempre tem): quem troca a chave decide para onde
-- vão os pagamentos dos clientes.
--
-- Ordem de deploy: aplique ANTES do front.
--
-- Cópia da 20261215000000_pix_keys (a da produção), gravada na develop com
-- esta versão. Na produção roda de novo sem efeito: tudo é "if not exists" /
-- "create or replace".
-- Versões 20261215 a 20261223: a produção e a develop gravaram migrations
-- diferentes nas versões 20261215, 20261216 e 20261217 (hotfixes da main x
-- features da develop). O CLI compara só a versão, então as da develop foram
-- para 20261221 a 20261223 e as da main ganharam cópias em 20261219 e 20261220,
-- para rodarem também na develop. Todas podem rodar de novo sem efeito.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Permissão nova no catálogo (mesma lista de src/modules/roles/permissions.ts,
--    com a catalog.manage da 20261221000000_product_catalog)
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
-- 2. Tabela
-- -----------------------------------------------------------------------------
create table if not exists public.clinic_pix_keys (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references public.clinics(id) on delete cascade,
  -- Gravada já normalizada pelo front (src/lib/pixKey.ts): CPF e CNPJ só com
  -- números, telefone +55DDDNÚMERO, e-mail e chave aleatória em minúsculas
  key_type text not null,
  key_value text not null,
  holder_name text not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint clinic_pix_keys_type_valid check (key_type in ('cpf', 'cnpj', 'phone', 'email', 'evp')),
  constraint clinic_pix_keys_value_format check (
    case key_type
      when 'cpf' then key_value ~ '^\d{11}$'
      when 'cnpj' then key_value ~ '^\d{14}$'
      when 'phone' then key_value ~ '^\+55\d{10,11}$'
      when 'email' then key_value ~ '^[^\s@A-Z]+@[^\s@A-Z]+\.[^\s@A-Z]+$' and char_length(key_value) <= 77
      when 'evp' then key_value ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    end
  ),
  constraint clinic_pix_keys_holder_length check (char_length(btrim(holder_name)) between 1 and 56)
);

create unique index if not exists clinic_pix_keys_clinic_key_uk
  on public.clinic_pix_keys (clinic_id, key_type, key_value);

create index if not exists clinic_pix_keys_clinic_created_idx
  on public.clinic_pix_keys (clinic_id, created_at);

alter table public.clinic_pix_keys enable row level security;

revoke all on public.clinic_pix_keys from anon, authenticated;
grant select, insert, update, delete on public.clinic_pix_keys to authenticated;

drop policy if exists clinic_pix_keys_select on public.clinic_pix_keys;
create policy clinic_pix_keys_select on public.clinic_pix_keys
  for select to authenticated
  using (public.is_clinic_member(clinic_id));

drop policy if exists clinic_pix_keys_insert on public.clinic_pix_keys;
create policy clinic_pix_keys_insert on public.clinic_pix_keys
  for insert to authenticated
  with check (public.has_clinic_permission(clinic_id, 'pix.manage'));

drop policy if exists clinic_pix_keys_update on public.clinic_pix_keys;
create policy clinic_pix_keys_update on public.clinic_pix_keys
  for update to authenticated
  using (public.has_clinic_permission(clinic_id, 'pix.manage'))
  with check (public.has_clinic_permission(clinic_id, 'pix.manage'));

drop policy if exists clinic_pix_keys_delete on public.clinic_pix_keys;
create policy clinic_pix_keys_delete on public.clinic_pix_keys
  for delete to authenticated
  using (public.has_clinic_permission(clinic_id, 'pix.manage'));

create or replace function public.clinic_pix_keys_before_write()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.holder_name := btrim(new.holder_name);
  new.updated_at := now();
  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, auth.uid());
  else
    -- Não muda de empresa nem de autor
    new.clinic_id := old.clinic_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

drop trigger if exists clinic_pix_keys_before_write on public.clinic_pix_keys;
create trigger clinic_pix_keys_before_write
  before insert or update on public.clinic_pix_keys
  for each row execute function public.clinic_pix_keys_before_write();

commit;
