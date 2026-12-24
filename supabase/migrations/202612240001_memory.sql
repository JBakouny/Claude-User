-- One memory per project, plus one for personal chats (project_id is null).
create table public.memories (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  project_id uuid,
  content text not null default '' check (length(content) <= 16000),
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  -- Set by the function while Claude is rewriting this memory.
  refreshing_at timestamptz,
  foreign key (project_id,owner_id) references public.projects(id,owner_id) on delete cascade,
  unique nulls not distinct (owner_id,project_id)
);
alter table public.memories enable row level security;
revoke all on public.memories from public,anon,authenticated;
grant select, insert(project_id,content,enabled), update(content,enabled,updated_at), delete
  on public.memories to authenticated;
grant all on public.memories to service_role;
create policy own_memories on public.memories to authenticated
  using (owner_id=(select auth.uid()) and exists(select from public.workroom_members))
  with check (owner_id=(select auth.uid()) and exists(select from public.workroom_members));

-- Rename, star and delete chats, and delete documents. The existing ownership policies still apply.
alter table public.chats add column starred boolean not null default false;
grant update(title,starred), delete on public.chats to authenticated;
grant delete on public.documents to authenticated;

-- Import earlier conversations as ordinary chats. Clients still cannot write turns directly.
-- Imported messages can exceed 8,000 characters. The function keeps that limit for new messages.
alter table public.turns drop constraint turns_prompt_check,
  add constraint turns_prompt_check check (length(trim(prompt)) between 1 and 120000);
alter table public.chats add column import_key text check (length(import_key) <= 100),
  add unique (owner_id,import_key);
create function public.import_chat(
  p_key text, p_project uuid, p_title text, p_created timestamptz, p_turns jsonb
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  new_chat uuid;
begin
  if caller is null or not exists (select from public.workroom_members where user_id = caller) then
    raise exception 'Workspace access has not been granted.' using errcode = '42501';
  end if;
  if p_key is null or jsonb_typeof(p_turns) is distinct from 'array'
    or jsonb_array_length(p_turns) not between 1 and 5000 then
    raise exception 'Invalid conversation.' using errcode = '22023';
  end if;
  -- The composite foreign key rejects a project that belongs to someone else.
  insert into public.chats (owner_id,project_id,title,created_at,import_key)
    values (caller,p_project,p_title,coalesce(p_created,now()),p_key)
    on conflict (owner_id,import_key) do nothing
    returning id into new_chat;
  if new_chat is null then return null; end if;
  insert into public.turns (id,owner_id,chat_id,prompt,output,status,created_at)
    select gen_random_uuid(), caller, new_chat, t.value->>'prompt', coalesce(t.value->>'output',''), 'complete',
      coalesce((t.value->>'created_at')::timestamptz,p_created,now()) + t.ordinality * interval '1 microsecond'
    from jsonb_array_elements(p_turns) with ordinality t;
  return new_chat;
end $$;
revoke all on function public.import_chat(text,uuid,text,timestamptz,jsonb) from public,anon;
grant execute on function public.import_chat(text,uuid,text,timestamptz,jsonb) to authenticated;
