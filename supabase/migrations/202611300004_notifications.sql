create table inventory.push_subscriptions (
 endpoint text primary key,
 staff_id uuid not null references inventory.staff(id) on delete cascade,
 subscription jsonb not null,
 created_at timestamptz not null default now()
);
create index push_subscriptions_staff on inventory.push_subscriptions(staff_id);
grant select,insert,update,delete on inventory.push_subscriptions to guardium_worker;
