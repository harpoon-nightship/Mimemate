-- Run once in the intended Supabase project's SQL Editor. Uses existing Auth users.
begin;

create table public.timemate_cloud_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision integer not null check (revision > 0),
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.timemate_cloud_revisions (
  user_id uuid not null references auth.users(id) on delete cascade,
  revision integer not null check (revision > 0),
  payload jsonb not null,
  updated_at timestamptz not null,
  primary key (user_id, revision)
);

alter table public.timemate_cloud_state enable row level security;
alter table public.timemate_cloud_revisions enable row level security;

revoke all on public.timemate_cloud_state, public.timemate_cloud_revisions from public, anon, authenticated;
grant select on public.timemate_cloud_state, public.timemate_cloud_revisions to authenticated;

create policy timemate_state_read_own on public.timemate_cloud_state for select to authenticated
  using (user_id = (select auth.uid()));
create policy timemate_history_read_own on public.timemate_cloud_revisions for select to authenticated
  using (user_id = (select auth.uid()));

-- Writes go through this function so revision comparison and history insertion are atomic.
-- No user_id parameter: the caller's authenticated UUID is the only possible owner.
create function public.timemate_save_state(expected_revision integer, next_payload jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  previous public.timemate_cloud_state%rowtype;
  new_revision integer;
begin
  if owner_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if expected_revision is null or expected_revision < 0 or next_payload is null
    or jsonb_typeof(next_payload) is distinct from 'object'
    or next_payload->>'scope' is distinct from 'schedule-tasks-v1'
    or next_payload - array['scope', 'settings', 'periods', 'courses', 'tasks'] <> '{}'::jsonb
    or jsonb_typeof(next_payload->'settings') is distinct from 'object'
    or (next_payload->'settings') - array['semesterStart', 'totalWeeks'] <> '{}'::jsonb
    or jsonb_typeof(next_payload->'settings'->'semesterStart') is distinct from 'string'
    or jsonb_typeof(next_payload->'settings'->'totalWeeks') is distinct from 'number'
    or jsonb_typeof(next_payload->'periods') is distinct from 'array'
    or jsonb_typeof(next_payload->'courses') is distinct from 'array'
    or jsonb_typeof(next_payload->'tasks') is distinct from 'array'
    or octet_length(next_payload::text) > 524288 then
    raise exception 'Invalid TimeMate snapshot' using errcode = '22023';
  end if;

  if expected_revision = 0 then
    insert into public.timemate_cloud_state (user_id, revision, payload)
      values (owner_id, 1, next_payload)
      on conflict (user_id) do nothing
      returning revision into new_revision;
    return new_revision;
  end if;

  select * into previous from public.timemate_cloud_state
    where user_id = owner_id for update;
  if not found or previous.revision <> expected_revision
    or previous.payload->>'scope' is distinct from 'schedule-tasks-v1' then return null; end if;
  if previous.payload = next_payload then return previous.revision; end if;

  insert into public.timemate_cloud_revisions (user_id, revision, payload, updated_at)
    values (owner_id, previous.revision, previous.payload, previous.updated_at);
  update public.timemate_cloud_state set revision = previous.revision + 1,
    payload = next_payload, updated_at = now() where user_id = owner_id
    returning revision into new_revision;
  delete from public.timemate_cloud_revisions
    where user_id = owner_id and revision <= new_revision - 21;
  return new_revision;
end;
$$;

revoke all on function public.timemate_save_state(integer, jsonb) from public, anon, authenticated;
grant execute on function public.timemate_save_state(integer, jsonb) to authenticated;

create function public.timemate_delete_cloud_data(expected_revision integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  -- Keep the next revision as a deletion marker so another device cannot
  -- recreate the snapshot using an earlier revision or initialize over it.
  update public.timemate_cloud_state
    set revision = revision + 1, payload = '{"scope":"deleted"}'::jsonb, updated_at = now()
    where user_id = owner_id and revision = expected_revision
      and payload->>'scope' = 'schedule-tasks-v1';
  if not found then return false; end if;

  delete from public.timemate_cloud_revisions where user_id = owner_id;
  return true;
end;
$$;

revoke all on function public.timemate_delete_cloud_data(integer) from public, anon, authenticated;
grant execute on function public.timemate_delete_cloud_data(integer) to authenticated;
notify pgrst, 'reload schema';
commit;
