-- Emailed sign-in codes replace authenticator-app MFA (decided 2026-12-07).
-- Supabase Auth has no email second factor, so the Worker issues a 6-digit code per Supabase session
-- (the JWT session_id claim) and admits staff routes only for sessions listed in verified_sessions.
-- Only the restricted Worker role can read or write either table.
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
