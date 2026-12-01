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
