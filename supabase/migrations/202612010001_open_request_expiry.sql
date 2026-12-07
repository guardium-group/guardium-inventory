-- Open (pending or approved, never closed) requests previously had no expiry date, so a requester's
-- name and phone could be kept indefinitely. They now expire one year after submission; closed
-- requests keep the approved rule of one year after closure. The 30-day notice, holds and the
-- RETENTION_ENABLED switch apply as before. Confirm the open-request period with Guardium before
-- enabling retention.
create or replace view inventory.expiry as
 select id::text, kind, case
  when kind='request' then coalesce(closed_at, created_at) + interval '1 year'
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
alter view inventory.expiry set (security_invoker = true);
