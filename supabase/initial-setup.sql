begin;
do $$ begin
 if to_regnamespace('inventory') is not null then
  raise exception 'Inventory schema already exists. Stop and review before applying the initial setup.';
 end if;
 if exists(select from pg_roles where rolname='guardium_worker') then
  raise exception 'Guardium Worker role already exists. Stop and review before applying initial setup.';
 end if;
end $$;

-- 202611300001_inventory.sql
create schema if not exists inventory;
revoke all on schema inventory from public, anon, authenticated;

create table inventory.staff (
  id uuid primary key, email text not null unique, active boolean not null default true,
  superadmin boolean not null default false, permissions text[] not null default '{}',
  sites uuid[] not null default '{}'
);
create table inventory.records (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('item','manufacturer','location','employee','request','site','check','supplier','order','terms','reason','asset')),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), closed_at timestamptz,
  hold boolean not null default false, gps_purged_at timestamptz
);
create index records_kind on inventory.records(kind,updated_at desc);
create unique index item_sku on inventory.records(lower(data->>'sku')) where kind='item';
create unique index asset_tag on inventory.records(lower(data->>'tag')) where kind='asset';
create unique index employee_number on inventory.records(lower(data->>'number')) where kind='employee' and data->>'number' <> '';
create table inventory.stock (
  item uuid references inventory.records(id), location uuid references inventory.records(id),
  available integer not null check (available >= 0), inspection integer not null check (inspection >= 0),
  primary key(item,location)
);
create table inventory.movements (
  id uuid primary key, item uuid not null references inventory.records(id), location uuid not null references inventory.records(id),
  destination uuid references inventory.records(id), employee uuid references inventory.records(id) on delete set null,
  actor uuid not null, kind text not null, quantity integer not null check(quantity>0),
  details jsonb not null, created_at timestamptz not null default now(), hold boolean not null default false
);
create index movements_employee on inventory.movements(employee,item);
create table inventory.audit (
  id bigint generated always as identity primary key, actor uuid, action text not null, record uuid,
  created_at timestamptz not null default now(), hold boolean not null default false
);
create table inventory.commands (
  id uuid primary key, actor uuid, action text not null, created_at timestamptz not null default now()
);
insert into inventory.records(kind,data) values
('location','{"name":"Inventory room","type":"room"}'),
('manufacturer','{"name":"Stormtech"}'),('manufacturer','{"name":"Opus"}'),
('reason','{"name":"Employment ended"}'),('reason','{"name":"Replacement needed"}');
insert into inventory.records(kind,data)
select 'item',jsonb_build_object('name',name,'sku',code||'-'||size,'size',size,'category','uniform','requestable',true,'threshold',0,'manufacturer',manufacturer)
from (values ('Black long-sleeve shirt','SHIRT',''),('Black long-sleeve sweater','SWEATER',''),('Stormtech 3-in-1 winter jacket','JACKET','Stormtech')) products(name, code, manufacturer)
cross join unnest(array['XS','S','M','L','XL','2XL','3XL','4XL','5XL']) sizes(size);
insert into inventory.records(kind,data)
select 'item',jsonb_build_object('name',name,'sku',code,'size','One size','category','uniform','requestable',true,'threshold',0)
from (values ('Tie','TIE'),('Toque','TOQUE'),('Cap','CAP')) products(name,code);
insert into inventory.records(kind,data)
select 'item',jsonb_build_object('name',name,'sku','SITE-'||ordinal,'category','site','threshold',0)
from unnest(array['Site jacket','Reflective wear','Cleats','Site binder','Radio','Site phone','Phone charger','Toilet paper','Pen','Tri-form','Handcuffs','Torch','Duty belt','Hand warmer','Foot warmer','Rain poncho']) with ordinality items(name,ordinal);


-- 202611300002_restricted_runtime.sql
-- Set the login password separately using a secure PostgreSQL administration session.
do $$ begin
 if not exists(select from pg_roles where rolname='guardium_worker') then
  create role guardium_worker login noinherit;
 end if;
end $$;
grant usage on schema inventory to guardium_worker;
grant select,insert,update,delete on inventory.records,inventory.stock,inventory.movements,inventory.commands to guardium_worker;
grant select,insert,update on inventory.staff to guardium_worker;
grant select,insert,update,delete on inventory.audit to guardium_worker;
grant usage on all sequences in schema inventory to guardium_worker;
create table inventory.import_rows (
 batch text not null,
 row_number integer not null,
 employee uuid references inventory.records(id) on delete set null,
 primary key(batch,row_number)
);
grant select,insert,update on inventory.import_rows to guardium_worker;


-- 202611300003_retention_view.sql
create view inventory.expiry as
 select id::text, kind, case
  when kind='request' then coalesce(closed_at, created_at) + interval '1 year' -- open requests: 1 year after submission (202612010001)
  when kind='check' then created_at + interval '2 years'
  when kind='employee' and data->>'ended' is not null then ((data->>'ended')::date + interval '3 years') at time zone 'America/Edmonton'
 end as expires, hold
 from inventory.records where kind in ('request','check','employee')
 union all
 select id::text,'gps',created_at + interval '90 days',hold
 from inventory.records where kind='check' and jsonb_typeof(data->'gps')='object'
 union all
 select id::text,'movement',created_at + interval '3 years',hold
 from inventory.movements where employee is null
 union all
 select id::text,'audit',created_at + interval '1 year',hold
 from inventory.audit;
grant select on inventory.expiry to guardium_worker;


-- 202611300004_notifications.sql
create table inventory.push_subscriptions (
 endpoint text primary key,
 staff_id uuid not null references inventory.staff(id) on delete cascade,
 subscription jsonb not null,
 created_at timestamptz not null default now()
);
create index push_subscriptions_staff on inventory.push_subscriptions(staff_id);
grant select,insert,update,delete on inventory.push_subscriptions to guardium_worker;


-- 202611300005_auth_recovery.sql
alter table inventory.staff add column auth_after integer not null default 0;


-- 202611300006_inventory_rls.sql
-- The Hono API performs application authorization. Only its restricted role
-- has row policies. Existing GRANT statements still constrain SQL operations.
revoke all on schema inventory from public, anon, authenticated;
revoke all on all tables in schema inventory from public, anon, authenticated;
revoke all on all sequences in schema inventory from public, anon, authenticated;

alter table inventory.staff enable row level security;
create policy worker_access on inventory.staff for all to guardium_worker using (true) with check (true);

alter table inventory.records enable row level security;
create policy worker_access on inventory.records for all to guardium_worker using (true) with check (true);

alter table inventory.stock enable row level security;
create policy worker_access on inventory.stock for all to guardium_worker using (true) with check (true);

alter table inventory.movements enable row level security;
create policy worker_access on inventory.movements for all to guardium_worker using (true) with check (true);

alter table inventory.audit enable row level security;
create policy worker_access on inventory.audit for all to guardium_worker using (true) with check (true);

alter table inventory.commands enable row level security;
create policy worker_access on inventory.commands for all to guardium_worker using (true) with check (true);

alter table inventory.import_rows enable row level security;
create policy worker_access on inventory.import_rows for all to guardium_worker using (true) with check (true);

alter table inventory.push_subscriptions enable row level security;
create policy worker_access on inventory.push_subscriptions for all to guardium_worker using (true) with check (true);

-- Use the caller's table privileges and RLS rather than the view owner's.
alter view inventory.expiry set (security_invoker = true);


-- 202612070001_email_sign_in_codes.sql
create table inventory.sign_in_codes (
 session_id text primary key,
 staff_id uuid not null references inventory.staff(id) on delete cascade,
 code_hash text not null,
 salt text not null,
 expires_at timestamptz not null,
 attempts integer not null default 0,
 last_sent_at timestamptz not null default now()
);
create index sign_in_codes_staff on inventory.sign_in_codes(staff_id);
grant select,insert,update,delete on inventory.sign_in_codes to guardium_worker;

create table inventory.verified_sessions (
 session_id text primary key,
 staff_id uuid not null references inventory.staff(id) on delete cascade,
 verified_at timestamptz not null default now()
);
create index verified_sessions_staff on inventory.verified_sessions(staff_id);
grant select,insert,update,delete on inventory.verified_sessions to guardium_worker;

revoke all on inventory.sign_in_codes, inventory.verified_sessions from public, anon, authenticated;

alter table inventory.sign_in_codes enable row level security;
create policy worker_access on inventory.sign_in_codes for all to guardium_worker using (true) with check (true);

alter table inventory.verified_sessions enable row level security;
create policy worker_access on inventory.verified_sessions for all to guardium_worker using (true) with check (true);

commit;
select
 (select count(*)::int from inventory.records where kind='item' and data->>'category'='uniform') as uniform_skus,
 (select count(*)::int from inventory.staff) as staff_accounts,
 (select count(*)::int from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='inventory' and c.relkind='r' and c.relrowsecurity) as rls_tables;
