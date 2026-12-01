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
