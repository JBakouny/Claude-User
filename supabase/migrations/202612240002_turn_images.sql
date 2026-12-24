-- Pictures sent with a message. Members can read their own. Only the function writes them.
alter table public.turns add unique (id,owner_id);
create table public.turn_images (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  turn_id uuid not null,
  position smallint not null check (position between 1 and 4),
  media_type text not null check (media_type in ('image/jpeg','image/png')),
  data text not null check (length(data) between 1 and 2000000),
  created_at timestamptz not null default now(),
  foreign key (turn_id,owner_id) references public.turns(id,owner_id) on delete cascade,
  unique (turn_id,position)
);
alter table public.turn_images enable row level security;
revoke all on public.turn_images from public,anon,authenticated;
grant select on public.turn_images to authenticated;
grant all on public.turn_images to service_role;
create policy own_turn_images on public.turn_images for select to authenticated
  using (owner_id=(select auth.uid()) and exists(select from public.workroom_members));
