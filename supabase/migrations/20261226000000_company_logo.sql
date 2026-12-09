-- =============================================================================
-- Logo da empresa (Configurações > Dados da empresa)
--
-- A logo aparece ao lado do nome da empresa no topo do app e fica guardada
-- para outros usos (site, vitrine, PDFs). Por isso o bucket company-logos é
-- público: quem tem o link vê a imagem, como numa página da empresa.
--
--  - Só PNG, JPEG ou WebP, até 1 MB. SVG fica de fora (pode levar script).
--  - O front reduz a imagem antes de enviar (lado maior de 512 px).
--  - Caminho: <empresa>/logo-<data>.<ext>. Enviar, trocar e apagar: só o
--    administrador da própria empresa. Sem regra de leitura para a equipe:
--    o link público basta e ninguém lista o bucket.
--  - clinics.logo_path guarda o caminho; muda só por clinic_set_logo, que
--    confere o admin e se o caminho é da pasta da empresa.
--  - clinic_member_summary passa a devolver logo_path (a equipe vê a logo).
-- =============================================================================

begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'company-logos',
  'company-logos',
  true,
  1024 * 1024,
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Pasta = id da empresa, e quem mexe é admin dela. O case evita erro de
-- conversão quando a pasta não é um uuid (vira recusa, não exceção).
create or replace function public.company_logo_folder_admin(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.is_clinic_admin_of(split_part(p_name, '/', 1)::uuid)
    else false
  end;
$$;

revoke execute on function public.company_logo_folder_admin(text) from public, anon;
grant execute on function public.company_logo_folder_admin(text) to authenticated;

drop policy if exists "company_logos_admin_select" on storage.objects;
create policy "company_logos_admin_select"
  on storage.objects
  for select
  to authenticated
  using (bucket_id = 'company-logos' and public.company_logo_folder_admin(name));

drop policy if exists "company_logos_admin_insert" on storage.objects;
create policy "company_logos_admin_insert"
  on storage.objects
  for insert
  to authenticated
  with check (bucket_id = 'company-logos' and public.company_logo_folder_admin(name));

drop policy if exists "company_logos_admin_delete" on storage.objects;
create policy "company_logos_admin_delete"
  on storage.objects
  for delete
  to authenticated
  using (bucket_id = 'company-logos' and public.company_logo_folder_admin(name));

alter table public.clinics
  add column if not exists logo_path text;

alter table public.clinics
  drop constraint if exists clinics_logo_path_format,
  add constraint clinics_logo_path_format check (
    logo_path is null
    or logo_path ~ '^[0-9a-f-]{36}/logo-[0-9]{1,16}\.(png|jpg|webp)$'
  );

create or replace function public.clinic_set_logo(
  p_clinic_id uuid,
  p_logo_path text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_path text := nullif(btrim(coalesce(p_logo_path, '')), '');
begin
  if auth.uid() is null or p_clinic_id is null or not public.is_clinic_admin_of(p_clinic_id) then
    raise exception 'Só o administrador da empresa pode trocar a logo.';
  end if;

  if v_path is not null and (
    split_part(v_path, '/', 1) <> p_clinic_id::text
    or v_path !~ '^[0-9a-f-]{36}/logo-[0-9]{1,16}\.(png|jpg|webp)$'
  ) then
    raise exception 'Logo inválida.';
  end if;

  if v_path is not null and not exists (
    select 1 from storage.objects o
     where o.bucket_id = 'company-logos' and o.name = v_path
  ) then
    raise exception 'A imagem da logo não foi enviada.';
  end if;

  update public.clinics
     set logo_path = v_path,
         updated_at = now()
   where id = p_clinic_id;

  return v_path;
end;
$$;

revoke execute on function public.clinic_set_logo(uuid, text) from public, anon;
grant execute on function public.clinic_set_logo(uuid, text) to authenticated;

-- O tipo de retorno muda: precisa recriar
drop function if exists public.clinic_member_summary(uuid);
create function public.clinic_member_summary(p_clinic_id uuid)
returns table (id uuid, name text, segment text, logo_path text)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.name, c.segment, c.logo_path
    from public.clinics c
   where c.id = p_clinic_id
     and public.is_clinic_member(p_clinic_id);
$$;

revoke execute on function public.clinic_member_summary(uuid) from public, anon;
grant execute on function public.clinic_member_summary(uuid) to authenticated;

commit;
