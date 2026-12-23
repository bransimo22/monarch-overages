-- Monarch Staffing Overages: shared database (Supabase / Postgres).
-- Safe to run again: it creates what is missing and replaces the functions. It never deletes data.
--
-- The browser never touches the tables. Row level security is on with no policies, so the only way in
-- is the om_* functions below, which check who is signed in, their role, and whether a month is locked.

create table if not exists public.om_members (
  email      text primary key check (email = lower(email)),
  name       text not null default '',
  role       text not null check (role in ('clerk', 'accountant', 'controller')),
  added_at   timestamptz not null default now()
);
-- versions come from one counter, so a record deleted and re-created never repeats an old version
create sequence if not exists public.om_version;
create table if not exists public.om_docs (
  key        text primary key,
  data       jsonb not null,
  version    bigint not null,
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);
create table if not exists public.om_audit (
  id     bigint generated always as identity primary key,
  at     timestamptz not null default now(),
  email  text not null,
  by     text not null,
  role   text not null,
  action text not null,
  detail text not null default ''
);
-- results of recent saves, so a save repeated after a dropped connection is not applied twice
create table if not exists public.om_saves (
  id     uuid primary key,
  email  text not null,
  result jsonb not null,
  at     timestamptz not null default now()
);

alter table public.om_members enable row level security;
alter table public.om_docs    enable row level security;
alter table public.om_audit   enable row level security;
alter table public.om_saves   enable row level security;
revoke all on public.om_members, public.om_docs, public.om_audit, public.om_saves from public, anon, authenticated;
revoke all on sequence public.om_version from public, anon, authenticated;

-- the signed-in person's team record; an error if they are not on the team
create or replace function public.om_member() returns public.om_members
language plpgsql stable security definer set search_path = '' as $$
declare m public.om_members;
begin
  select t.* into m from public.om_members t
    join auth.users u on lower(u.email) = t.email
   where u.id = auth.uid() and u.email_confirmed_at is not null;
  if m.email is null then raise exception 'OM_NOT_MEMBER' using errcode = '42501'; end if;
  return m;
end $$;

-- a month's record without the step sign-offs (clerks may change only the sign-offs)
create or replace function public.om_period_core(p jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('status', 'open', 'adjustments', '[]'::jsonb, 'invoices', '{}'::jsonb) || (coalesce(p, '{}'::jsonb) - 'steps')
$$;
-- budget lines without the billing terms a Property Accountant may change
create or replace function public.om_lines_core(p jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(e - array['rateMode', 'flatRate', 'rateEmpId', 'billable', 'note', 'prior'] order by i), '[]'::jsonb)
    from jsonb_array_elements(coalesce(p, '[]'::jsonb)) with ordinality t(e, i)
$$;
-- the first n items of a list, n being the length of the old list
create or replace function public.om_head(p_new jsonb, p_old jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(e order by i), '[]'::jsonb)
    from jsonb_array_elements(p_new) with ordinality t(e, i) where i <= jsonb_array_length(coalesce(p_old, '[]'::jsonb))
$$;

-- everything that changed since the caller last looked. p_known = {key: version}
create or replace function public.om_pull(p_known jsonb default '{}'::jsonb, p_audit bigint default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.om_members := public.om_member();
begin
  return jsonb_build_object(
    'me', jsonb_build_object('email', m.email, 'name', m.name, 'role', m.role),
    'docs', (select coalesce(jsonb_agg(jsonb_build_object('key', d.key, 'version', d.version, 'data', d.data)), '[]'::jsonb)
               from public.om_docs d where d.version is distinct from (p_known ->> d.key)::bigint),
    'gone', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(p_known) k
              where not exists (select 1 from public.om_docs d where d.key = k)),
    'audit', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'at', a.at, 'by', a.by, 'role', a.role, 'action', a.action, 'detail', a.detail) order by a.id desc), '[]'::jsonb)
                from (select * from public.om_audit x where x.id > p_audit order by x.id desc limit 400) a)
  );
end $$;

-- save a set of changes together, or none of them.
-- p_changes = [{key, version (0 if new), data (null to delete)}]. p_replace: a Controller restoring a backup or clearing all data.
create or replace function public.om_save(p_id uuid, p_changes jsonb, p_audit jsonb, p_replace boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m public.om_members := public.om_member();
  ch jsonb; k text; nu jsonb; cur public.om_docs; mon text; ok boolean;
  conflicts jsonb := '[]'::jsonb; versions jsonb := '{}'::jsonb; res jsonb; unlocking text[] := '{}'; v bigint;
begin
  perform pg_advisory_xact_lock(724001);
  select s.result into res from public.om_saves s where s.id = p_id and s.email = m.email;
  if res is not null then return res; end if;
  if p_replace and m.role <> 'controller' then raise exception 'OM: Only the Controller can replace all data.'; end if;

  for ch in select * from jsonb_array_elements(p_changes) loop
    k := ch ->> 'key';
    select d.version into v from public.om_docs d where d.key = k;
    if coalesce(v, 0) <> coalesce((ch ->> 'version')::bigint, 0) then conflicts := conflicts || to_jsonb(k); end if;
    v := null;
    if k like 'period_%' and m.role = 'controller' and coalesce(ch #>> '{data,status}', 'open') <> 'locked' then unlocking := unlocking || substr(k, 8); end if;
  end loop;
  if jsonb_array_length(conflicts) > 0 then return jsonb_build_object('ok', false, 'conflicts', conflicts); end if;

  -- check every change against the rules before writing any
  for ch in select * from jsonb_array_elements(p_changes) loop
    k := ch ->> 'key'; nu := nullif(ch -> 'data', 'null'::jsonb);
    cur := null; select d.* into cur from public.om_docs d where d.key = k;
    ok := false;
    if k !~ '^(settings|properties|siteAliases|budgetLines|employees|rates|meta|period_\d{4}-\d{2}|week_\d{4}-\d{2}-\d{2})$' then
      raise exception 'OM: Unknown record %.', k; end if;
    if p_replace then ok := true;
    elsif k like 'week_%' then
      mon := substr(k, 6, 7);
      if exists (select 1 from public.om_docs d where d.key = 'period_' || mon and d.data ->> 'status' = 'locked') and not mon = any (unlocking) then
        raise exception 'OM: % is locked. The Controller has to unlock it before its hours can change.', to_char(to_date(mon, 'YYYY-MM'), 'FMMonth YYYY'); end if;
      ok := m.role in ('clerk', 'controller');
    elsif k like 'period_%' then
      if nu is null then ok := false;
      elsif m.role = 'controller' then ok := true;
      elsif cur.data ->> 'status' = 'locked' then
        raise exception 'OM: % is locked. Only the Controller can unlock it.', to_char(to_date(substr(k, 8), 'YYYY-MM'), 'FMMonth YYYY');
      elsif m.role = 'accountant' then ok := true;
      else ok := public.om_period_core(cur.data) = public.om_period_core(nu); end if;
    elsif nu is null then ok := false;
    elsif m.role = 'controller' then ok := true;
    elsif k in ('employees', 'rates', 'siteAliases') then ok := m.role = 'clerk';
    elsif k = 'properties' then ok := m.role = 'clerk' and public.om_head(nu, cur.data) = coalesce(cur.data, '[]'::jsonb);
    elsif k = 'budgetLines' then ok := m.role = 'accountant' and public.om_lines_core(nu) = public.om_lines_core(cur.data);
    end if;
    if not ok then raise exception 'OM: Your role (%) cannot make that change.', m.role; end if;
  end loop;

  for ch in select * from jsonb_array_elements(p_changes) loop
    k := ch ->> 'key'; nu := nullif(ch -> 'data', 'null'::jsonb);
    if nu is null then delete from public.om_docs d where d.key = k; versions := versions || jsonb_build_object(k, null);
    else
      insert into public.om_docs as d (key, data, version, updated_by) values (k, nu, nextval('public.om_version'), m.email)
        on conflict (key) do update set data = excluded.data, version = excluded.version, updated_at = now(), updated_by = excluded.updated_by
        returning d.version into v;
      versions := versions || jsonb_build_object(k, v);
    end if;
  end loop;

  -- who and when come from the sign-in, not from the browser
  insert into public.om_audit (email, by, role, action, detail)
    select m.email, coalesce(nullif(m.name, ''), m.email), m.role, left(coalesce(a ->> 'action', ''), 200), left(coalesce(a ->> 'detail', ''), 2000)
      from jsonb_array_elements(coalesce(p_audit, '[]'::jsonb)) with ordinality t(a, i) order by i;
  res := jsonb_build_object('ok', true, 'versions', versions);
  insert into public.om_saves (id, email, result) values (p_id, m.email, res);
  delete from public.om_saves s where s.at < now() - interval '2 days';
  return res;
end $$;

-- team management, Controller only
create or replace function public.om_team() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.om_members := public.om_member();
begin
  if m.role <> 'controller' then raise exception 'OM: Only the Controller can manage the team.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('email', t.email, 'name', t.name, 'role', t.role,
            'login', exists (select 1 from auth.users u where lower(u.email) = t.email),
            'lastSignIn', (select u.last_sign_in_at from auth.users u where lower(u.email) = t.email)) order by t.name, t.email), '[]'::jsonb) from public.om_members t);
end $$;
create or replace function public.om_team_set(p_email text, p_name text, p_role text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.om_members := public.om_member(); e text := lower(trim(p_email));
begin
  if m.role <> 'controller' then raise exception 'OM: Only the Controller can manage the team.'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'OM: Enter a full email address.'; end if;
  if e = m.email and p_role <> 'controller' then raise exception 'OM: You cannot change your own role. Ask another Controller.'; end if;
  insert into public.om_members (email, name, role) values (e, trim(p_name), p_role)
    on conflict (email) do update set name = excluded.name, role = excluded.role;
  insert into public.om_audit (email, by, role, action, detail) values (m.email, coalesce(nullif(m.name, ''), m.email), m.role, 'Changed team', e || ': ' || p_role);
  return public.om_team();
end $$;
create or replace function public.om_team_remove(p_email text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.om_members := public.om_member(); e text := lower(trim(p_email));
begin
  if m.role <> 'controller' then raise exception 'OM: Only the Controller can manage the team.'; end if;
  if e = m.email then raise exception 'OM: You cannot remove yourself. Ask another Controller.'; end if;
  delete from public.om_members t where t.email = e;
  insert into public.om_audit (email, by, role, action, detail) values (m.email, coalesce(nullif(m.name, ''), m.email), m.role, 'Changed team', e || ': removed');
  return public.om_team();
end $$;

-- only signed-in people may call these; the helpers are internal
revoke execute on function public.om_member(), public.om_period_core(jsonb), public.om_lines_core(jsonb), public.om_head(jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.om_pull(jsonb, bigint), public.om_save(uuid, jsonb, jsonb, boolean), public.om_team(), public.om_team_set(text, text, text), public.om_team_remove(text) from public, anon;
grant execute on function public.om_pull(jsonb, bigint), public.om_save(uuid, jsonb, jsonb, boolean), public.om_team(), public.om_team_set(text, text, text), public.om_team_remove(text) to authenticated;

-- First run only: make yourself the first Controller (use the email you sign in with), then add everyone else inside the app.
-- insert into public.om_members (email, name, role) values ('you@example.com', 'Your name', 'controller');
