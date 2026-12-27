# Production readiness

The 1 December 2026 redesign and hardening pass is local only. Nothing in it has been deployed.

## Verified automatically (`npm test`, `npm run test:browser`)

| Area | How it's verified |
|---|---|
| API rules, permissions and stock integrity | `tests/worker-api.test.ts` runs the real `src/worker.ts` against Postgres. PGlite is loaded with `supabase/initial-setup.sql` and reached over the Postgres wire protocol. Only Supabase Auth and Turnstile are stubbed. 18 tests cover the items below. |
| Database lockdown | `tests/schema.test.ts`: row-level security on every table, `anon` and `authenticated` refused, and the restricted `guardium_worker` role able to operate |
| UI logic | `tests/inventory.test.ts`: low stock, request progress, employee matching, holdings and label lookup |
| End-to-end flows | `tests/browser-walkthrough.mjs`, run at desktop and phone sizes. See below. |
| Responsive layout, touch and roles | `tests/browser-devices.mjs`, on 9 screen sizes from 320 to 1920 px. See below. |
| Onboarding and offline sync | `tests/browser-smoke.mjs`: temporary password → personal password → dashboard (no authenticator step), and an offline site check that syncs. Also checks a mismatched new password is stopped before anything is sent, password fields clear after a submit, and the show-password button |
| Sign-in input rules | `tests/auth-input.test.ts`: emails trimmed and lower-cased, new passwords 12+ characters and at most 72 bytes, auth errors shown in fixed wording that doesn't reveal whether an account exists |

The Worker API tests cover:
- **Authentication:** missing, rejected and unfinished-setup sessions are refused, as are disabled and revoked staff. A password-only session is accepted (no MFA).
- **Headers:** every API response carries the security headers.
- **Permissions:** permission denials, record filtering by role and site, and GPS removal.
- **Request flow:** public form and Turnstile → approval → partial and complete handover.
- **Approval:** an employee whose employment has ended can't be approved.
- **Stock:** retried movements apply once, stock never goes negative, and returns and inspection behave as specified.
- **Holdings:** full-history holdings.
- **Site checks:** site-scoped sync.
- **Exports:** the GPS permission is required, CSV formula injection is blocked, and exports are audited.
- **Retention:** expiry dates are correct.

The browser walkthrough covers:
- the request walkthrough;
- keyboard use and visible focus;
- the load-failure and offline-with-no-data states;
- label PDFs and location labels;
- excluded ended employees;
- password reset: no authenticator step, and saving signs out to the sign-in screen;
- sign-out cleanup;
- fonts and brand assets working offline.

Both browser suites run under the production Content-Security-Policy. The demo server applies `public/_headers`, and any CSP violation fails the test.

The device suite checks, on every size:
- no sideways scrolling;
- sidebar or drawer navigation;
- panels fitting the screen;
- touch targets of at least 44 px;
- no oversized icons;
- no CSP violations;
- role-filtered navigation.

## Changes in this pass that need deploying with care

1. **Database migration `supabase/migrations/202612010001_open_request_expiry.sql`.** Open (pending or approved) requests now expire one year after submission. Before this, they never expired and kept the requester's name and phone indefinitely. **Applied to the production database on 21 December 2026**, after Guardium confirmed the one-year period for open requests. Fresh installs get it from `initial-setup.sql`. Once `RETENTION_ENABLED=true`, this also deletes **approved but never-issued** requests after a year, and with them the record of what that employee is still owed. These appear in Reports → Records near expiry 30 days beforehand, where a hold can keep them.
2. **`public/_headers`:** Content-Security-Policy, framing protection, HSTS and related headers for the static app.
   - `connect-src` names the production Supabase project, `https://iyoeqtiuunvimoxidkuu.supabase.co`. A staging deployment that uses a different Supabase project must change that origin, or sign-in will be blocked.
   - After deploying, check the response headers on `https://staff.guardiumsecurity.com/` and `/request`.
3. **API additions and rules in `src/worker.ts`** (no existing contract changed):
   - security headers on every `/api/*` response;
   - `GET /api/staff/holdings`, which needs inventory or issue access;
   - approval refuses an employee whose end date has passed (HTTP 409).
4. **Service worker cache `guardium-shell-v2`.** Installed devices replace the old shell on their next online visit.
5. **Authenticator app (MFA) removed (December 2026).** Staff sign in with email and password only, and a reset link goes straight to the new-password form. The service worker cache is now `guardium-shell-v3`, so installed devices drop the old sign-in screens. Order:
   1. Deploy the build.
   2. Run `scripts/remove-authenticators.ps1`: a dry run first (counts only), then again typing REMOVE. Supabase refuses a reset-link password change for an account that still has an authenticator. Running this before the deploy would send staff on the old build to "Set up authenticator".
   3. Optionally disable TOTP enrollment in Supabase Auth → Multi-Factor. Turning MFA back on later means every staff member enrolls again.
6. **Activity log (Release 0, December 2026): apply migration `supabase/migrations/202612220001_audit_details.sql` before deploying.** It adds `inventory.audit.details` and `inventory.staff.name`, and three indexes on the audit table.
   - **Why the order matters:** from Release 0 on, every save writes `audit.details` and the Movements list reads `staff.name`. Code deployed without the migration makes every save and the Movements list fail until it's applied. Applying it fixes that straight away; no rollback is needed.
   - **Applied to the production database on 23 December 2026**, before Release 0 was deployed. Fresh installs get it from `initial-setup.sql`.
   - For any other database (staging, or a restore from an older backup):
     1. Run the check query below first. The migration isn't written to be rerun: on a database that already has it, it stops at `column "details" of relation "audit" already exists`.
     2. Apply the migration at a quiet time; the index builds briefly block writes.
     3. In the same SQL session, name the superadmin accounts: `update inventory.staff set name = '<name>' where email = '<email>';`. Settings → Accounts can't change superadmin accounts, by design. Until one has a name, Activity shows the email and History shows "by a staff member".
     4. Deploy with `npm run deploy`, then check one item edit in Activity.
   - **The check query** returns 6 rows when the migration is fully applied: 2 columns, 3 indexes and 1 name check. Fewer rows means it's partly applied. Don't use `information_schema` for this check: it lists only objects the current role has privileges on, and in production it showed 0 rows although the migration was applied.

     ```sql
     select current_database() as db, 'column' as what, c.relname||'.'||a.attname as name, format_type(a.atttypid,a.atttypmod) as detail
       from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='inventory' and not a.attisdropped
        and ((c.relname='audit' and a.attname='details') or (c.relname='staff' and a.attname='name'))
     union all
     select current_database(), 'index', c.relname, null
       from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='inventory' and c.relkind='i' and c.relname in ('audit_created_at','audit_actor_id','audit_record_id')
     union all
     select current_database(), 'check', conname, pg_get_constraintdef(oid)
       from pg_constraint where conrelid='inventory.staff'::regclass and contype='c' and pg_get_constraintdef(oid) ilike '%name%';
     ```

## Still to verify on staging, with real services and synthetic data

These can't be tested locally. They need the real Supabase project, Cloudflare and email.

- [ ] Deploy the build to a staging environment with its own Supabase project, synthetic data and a Turnstile test widget. Update `connect-src` for that project.
- [ ] Sign in as a new staff member: temporary password → personal password → dashboard.
- [ ] Reset a password by email: delivery through Resend, then the `/recover` link → new password twice → signed out → sign in with the new password. Other devices signed in to that account must be signed out once their current access token expires (up to the JWT lifetime, about an hour). Opening a reset link and then going to `/` without saving must still show the new-password form, not the dashboard. Try it on an account that once had an authenticator, after running `scripts/remove-authenticators.ps1`.
- [ ] Submit a genuine Turnstile request on `/request`. Confirm the rate limit returns 429 after 8 requests in a minute.
- [ ] Issue the same SKU from two devices at the same moment. Exactly one succeeds and stock never goes negative. PGlite is a single session, so real row-lock contention can only be tested on real Postgres.
- [ ] Confirm the security headers are present and that browser devtools show no CSP violations during sign-in, Turnstile and label printing.
- [ ] Install the PWA on a target Android phone and an iPhone. Check the icon, offline reload, a site check saved offline and synced later, and photo label scanning.
- [ ] Restore a backup to an isolated database, re-apply retention, then set `RETENTION_ENABLED=true` (as described in `SETUP.md`).
- [ ] Pilot with an inventory manager and a field supervisor before introducing real employee data.

## Open product decisions (not blockers)

| Decision | Current behaviour |
|---|---|
| Read-access audit | Writes and exports are audited; viewing personal data is not |
| Approvers adding employees | An approve-only manager can't add an employee who is missing from People (needs the people permission) |
| Serialized assets for issue-only staff | Asset records need the inventory permission, so issue-only staff can't issue serialized items |
| Shared phones | Unsynced site checks, which may include GPS, stay on the device after sign-out until they sync. Everything else is cleared. |
