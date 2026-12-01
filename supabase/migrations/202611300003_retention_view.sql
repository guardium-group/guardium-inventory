create view inventory.expiry as
 select id::text, kind, case
  when kind='request' then closed_at + interval '1 year'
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
