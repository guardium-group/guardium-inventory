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
