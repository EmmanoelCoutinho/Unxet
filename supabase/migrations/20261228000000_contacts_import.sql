-- =============================================================================
-- Importar contatos na Carteira
--
-- Permissão nova contacts.import (administrador sempre tem). A importação em si
-- é feita pela edge function import-contacts (planilha, agenda .vcf e, para
-- quem usa WhatsApp por QR Code, os contatos do aparelho na Evolution).
--
-- Ordem de deploy: aplique ANTES da edge function import-contacts e do front.
-- =============================================================================

begin;

-- Mesma lista de src/modules/roles/permissions.ts (mudar os dois lugares)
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
    'contacts.import',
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

commit;
