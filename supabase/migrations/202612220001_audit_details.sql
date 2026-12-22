-- Activity log: what changed in each audit entry, and display names for staff.
alter table inventory.audit add column details jsonb;
alter table inventory.staff add column name text
  check (name is null or char_length(name) between 1 and 80);
create index audit_created_at on inventory.audit (created_at);
create index audit_actor_id on inventory.audit (actor, id desc);
create index audit_record_id on inventory.audit (record, id desc);
