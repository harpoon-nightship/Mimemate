-- Apply after timemate-cloud.sql. Existing rows keep their scope until the owner opts in.
begin;

-- Writes go through this function so revision comparison and history insertion are atomic.
-- No user_id parameter: the caller's authenticated UUID is the only possible owner.
create or replace function public.timemate_save_state(expected_revision integer, next_payload jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  previous public.timemate_cloud_state%rowtype;
  new_revision integer;
  next_scope text := next_payload->>'scope';
begin
  if owner_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if expected_revision is null or expected_revision < 0 or next_payload is null
    or jsonb_typeof(next_payload) is distinct from 'object'
    or next_scope is null or next_scope not in ('schedule-tasks-v1', 'workspace-v2')
    or next_payload - array['scope', 'settings', 'periods', 'courses', 'tasks', 'extras'] <> '{}'::jsonb
    or (next_scope = 'schedule-tasks-v1' and next_payload ? 'extras')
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

  if next_scope = 'workspace-v2' and (
    jsonb_typeof(next_payload->'extras') is distinct from 'object'
    or (next_payload->'extras') - array['events', 'plans', 'goals', 'grades', 'ledger', 'reviews', 'targetAvg'] <> '{}'::jsonb
    or jsonb_typeof(next_payload->'extras'->'events') is distinct from 'array'
    or jsonb_typeof(next_payload->'extras'->'plans') is distinct from 'array'
    or jsonb_typeof(next_payload->'extras'->'goals') is distinct from 'array'
    or jsonb_typeof(next_payload->'extras'->'grades') is distinct from 'array'
    or jsonb_typeof(next_payload->'extras'->'ledger') is distinct from 'array'
    or jsonb_typeof(next_payload->'extras'->'reviews') is distinct from 'object'
    or jsonb_typeof(next_payload->'extras'->'targetAvg') is distinct from 'number'
  ) then
    raise exception 'Invalid TimeMate workspace extras' using errcode = '22023';
  end if;
  if next_scope = 'workspace-v2' and (next_payload->'extras'->>'targetAvg')::numeric not between 0 and 100 then
    raise exception 'Invalid TimeMate grade target' using errcode = '22023';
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
    or coalesce(previous.payload->>'scope', '') not in ('schedule-tasks-v1', 'workspace-v2')
    or (previous.payload->>'scope' = 'workspace-v2' and next_scope <> 'workspace-v2') then
    return null;
  end if;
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

create or replace function public.timemate_delete_cloud_data(expected_revision integer)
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
      and payload->>'scope' in ('schedule-tasks-v1', 'workspace-v2');
  if not found then return false; end if;

  delete from public.timemate_cloud_revisions where user_id = owner_id;
  return true;
end;
$$;

revoke all on function public.timemate_delete_cloud_data(integer) from public, anon, authenticated;
grant execute on function public.timemate_delete_cloud_data(integer) to authenticated;
notify pgrst, 'reload schema';
commit;
