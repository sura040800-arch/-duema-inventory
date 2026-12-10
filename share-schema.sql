-- Duel Masters Inventory: shared collection schema
-- Run this entire file in Supabase SQL Editor.
create table if not exists public.dm_share_groups (
  id uuid primary key default gen_random_uuid(),
  invite_code text not null unique,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.dm_share_members (
  group_id uuid not null references public.dm_share_groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);
create table if not exists public.dm_shared_collections (
  group_id uuid primary key references public.dm_share_groups(id) on delete cascade,
  payload jsonb not null default '{"owned":{},"favs":{},"decks":[]}'::jsonb,
  revision bigint not null default 1,
  updated_at timestamptz not null default now()
);

create or replace function public.dm_is_share_member(p_group_id uuid)
returns boolean language sql stable security definer set search_path=public
as $func$
  select exists(
    select 1 from public.dm_share_members
    where group_id=p_group_id and user_id=auth.uid()
  );
$func$;
grant execute on function public.dm_is_share_member(uuid) to authenticated;

alter table public.dm_share_groups enable row level security;
alter table public.dm_share_members enable row level security;
alter table public.dm_shared_collections enable row level security;

drop policy if exists dm_groups_member_read on public.dm_share_groups;
create policy dm_groups_member_read on public.dm_share_groups for select
using (public.dm_is_share_member(id));
drop policy if exists dm_members_read on public.dm_share_members;
create policy dm_members_read on public.dm_share_members for select
using (user_id=auth.uid() or public.dm_is_share_member(group_id));
drop policy if exists dm_collection_member_read on public.dm_shared_collections;
create policy dm_collection_member_read on public.dm_shared_collections for select
using (public.dm_is_share_member(group_id));
drop policy if exists dm_collection_member_update on public.dm_shared_collections;
create policy dm_collection_member_update on public.dm_shared_collections for update
using (exists (select 1 from public.dm_share_members m where m.group_id=dm_shared_collections.group_id and m.user_id=auth.uid()))
with check (public.dm_is_share_member(group_id));

create or replace function public.dm_create_share_group()
returns table(group_id uuid, invite_code text)
language plpgsql security definer set search_path=public
as $$
declare new_group uuid; new_code text;
begin
  if auth.uid() is null then raise exception 'ログインが必要です'; end if;
  if exists(select 1 from public.dm_share_members where user_id=auth.uid()) then
    raise exception 'この端末は既に共有グループに参加しています';
  end if;
  loop
    new_code := upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
    exit when not exists(select 1 from public.dm_share_groups as g where g.invite_code=new_code);
  end loop;
  insert into public.dm_share_groups(invite_code,owner_id) values(new_code,auth.uid()) returning id into new_group;
  insert into public.dm_share_members(group_id,user_id) values(new_group,auth.uid());
  insert into public.dm_shared_collections(group_id) values(new_group);
  return query select new_group,new_code;
end $$;

create or replace function public.dm_join_share_group(p_invite_code text)
returns uuid
language plpgsql security definer set search_path=public
as $$
declare target_group uuid;
begin
  if auth.uid() is null then raise exception 'ログインが必要です'; end if;
  select id into target_group from public.dm_share_groups where invite_code=upper(trim(p_invite_code));
  if target_group is null then raise exception '招待コードが見つかりません'; end if;
  insert into public.dm_share_members(group_id,user_id) values(target_group,auth.uid())
  on conflict do nothing;
  return target_group;
end $$;

-- Remove the previous all-groups leave function before installing the scoped version.
drop function if exists public.dm_leave_share_group();
create or replace function public.dm_leave_share_group(p_group_id uuid)
returns void language plpgsql security definer set search_path=public
as $func$
begin
  if auth.uid() is null then raise exception 'ログインが必要です'; end if;
  delete from public.dm_share_members where group_id=p_group_id and user_id=auth.uid();
end $func$;

grant execute on function public.dm_create_share_group() to authenticated;
grant execute on function public.dm_join_share_group(text) to authenticated;
grant execute on function public.dm_leave_share_group(uuid) to authenticated;
grant select on public.dm_share_groups,public.dm_share_members,public.dm_shared_collections to authenticated;
grant update on public.dm_shared_collections to authenticated;

-- Enable live updates for connected family devices.
do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
     and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='dm_shared_collections') then
    alter publication supabase_realtime add table public.dm_shared_collections;
  end if;
end $$;
