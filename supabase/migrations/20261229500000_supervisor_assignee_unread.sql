-- Admin (e cargos com "ver todas as conversas") acompanha o que o atendente
-- responsável ainda não leu: na conversa de outro atendente, a bolinha de não
-- lidas mostra as mensagens do cliente depois da última leitura do responsável.
--
-- conversation_reads só mostra as leituras da própria pessoa, por isso a
-- contagem é security definer e confere a permissão de quem pergunta.

create or replace function public.get_assignee_unread_counts(p_conversation_ids uuid[])
returns table(conversation_id uuid, unread_count integer)
language sql
stable
security definer
set search_path = public
as $$
  select
    c.id as conversation_id,
    count(m.id)::int as unread_count
  from public.conversations c
  left join public.conversation_reads cr
    on cr.conversation_id = c.id
   and cr.user_id = c.assigned_user_id
  left join public.messages m
    on m.conversation_id = c.id
   and m.direction = 'inbound'
   and m.created_at > coalesce(cr.last_read_at, 'epoch'::timestamptz)
  where c.id = any(p_conversation_ids)
    and c.assigned_user_id is not null
    and public.has_clinic_permission(c.clinic_id, 'conversations.all')
  group by c.id;
$$;

revoke all on function public.get_assignee_unread_counts(uuid[]) from public, anon;
grant execute on function public.get_assignee_unread_counts(uuid[]) to authenticated;

-- Quando o atendente abre a conversa, a bolinha some na tela do admin na hora:
-- quem vê todas as conversas enxerga as leituras da empresa, em tempo real
drop policy if exists conversation_reads_select_supervisor on public.conversation_reads;
create policy conversation_reads_select_supervisor
  on public.conversation_reads
  for select
  to authenticated
  using (
    clinic_id = public.current_clinic_id()
    and public.has_clinic_permission(clinic_id, 'conversations.all')
  );

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'conversation_reads'
  ) then
    alter publication supabase_realtime add table public.conversation_reads;
  end if;
end $$;
