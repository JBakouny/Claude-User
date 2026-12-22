-- Existing document threads retain their original parent and history.
alter table public.projects add column description text not null default ''
  check (length(description) <= 2000);
grant insert(description), update(title,description) on public.projects to authenticated;
-- The existing own_projects policy requires both membership and ownership.
grant delete on public.projects to authenticated;

create table public.chats (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  project_id uuid,
  title text not null check (length(trim(title)) between 1 and 160),
  created_at timestamptz not null default now(),
  foreign key (project_id,owner_id) references public.projects(id,owner_id) on delete cascade,
  unique (id,owner_id)
);
create index on public.chats(owner_id,project_id,created_at);
alter table public.chats enable row level security;
revoke all on public.chats from public,anon,authenticated;
grant select, insert(project_id,title) on public.chats to authenticated;
grant all on public.chats to service_role;
create policy own_chats on public.chats to authenticated
  using (owner_id=(select auth.uid()) and exists(select from public.workroom_members))
  with check (owner_id=(select auth.uid()) and exists(select from public.workroom_members));

alter table public.turns alter column document_id drop not null,
  add column chat_id uuid,
  add foreign key (chat_id,owner_id) references public.chats(id,owner_id) on delete cascade,
  add check (num_nonnulls(chat_id,document_id)=1);
create index on public.turns(chat_id,created_at) where chat_id is not null;
