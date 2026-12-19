create table public.workroom_members (
  user_id uuid primary key references auth.users on delete cascade
);
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users on delete cascade,
  title text not null check(length(trim(title)) between 1 and 160),
  instructions text not null default '' check(length(instructions)<=8000),
  created_at timestamptz not null default now(),
  unique(id,owner_id)
);
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  owner_id uuid not null default auth.uid(),
  title text not null check(length(trim(title)) between 1 and 200),
  instructions text not null default '' check(length(instructions)<=8000),
  kind text not null check(kind in ('text','pdf')),
  source text not null check(length(source)<=2800000),
  created_at timestamptz not null default now(),
  foreign key(project_id,owner_id) references public.projects(id,owner_id) on delete cascade,
  unique(id,owner_id)
);
create table public.turns (
  id uuid primary key,
  owner_id uuid not null,
  document_id uuid not null,
  prompt text not null check(length(trim(prompt)) between 1 and 8000),
  output text not null default '',
  status text not null check(status in ('pending','complete','truncated','failed')),
  created_at timestamptz not null default now(),
  foreign key(document_id,owner_id) references public.documents(id,owner_id) on delete cascade
);
create index on public.projects(owner_id,created_at);
create index on public.documents(project_id,created_at);
create index on public.turns(document_id,created_at);
create unique index single_generation on public.turns(owner_id) where status='pending';
alter table public.workroom_members enable row level security;
alter table public.projects enable row level security;
alter table public.documents enable row level security;
alter table public.turns enable row level security;
revoke all on public.workroom_members,public.projects,public.documents,public.turns from public,anon,authenticated;
grant select on public.workroom_members,public.projects,public.documents,public.turns to authenticated;
grant insert(title,instructions),update(title,instructions) on public.projects to authenticated;
grant insert(project_id,title,instructions,kind,source),update(title,instructions) on public.documents to authenticated;
grant all on public.workroom_members,public.projects,public.documents,public.turns to service_role;
create policy own_membership on public.workroom_members for select to authenticated using(user_id=(select auth.uid()));
create policy own_projects on public.projects to authenticated using(owner_id=(select auth.uid()) and exists(select from public.workroom_members)) with check(owner_id=(select auth.uid()) and exists(select from public.workroom_members));
create policy own_documents on public.documents to authenticated using(owner_id=(select auth.uid()) and exists(select from public.workroom_members)) with check(owner_id=(select auth.uid()) and exists(select from public.workroom_members));
create policy own_turns on public.turns for select to authenticated using(owner_id=(select auth.uid()) and exists(select from public.workroom_members));
