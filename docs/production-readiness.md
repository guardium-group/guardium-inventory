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
| Onboarding and offline sync | `tests/browser-smoke.mjs`: temporary password → personal password → emailed code → dashboard, password checks and the show-password button, and an offline site check that syncs |

The Worker API tests cover:
- **Authentication:** missing, rejected, unverified (no emailed code yet) and unfinished-setup sessions are refused, as are disabled and revoked staff.
- **Emailed sign-in codes:** a code reaches only the account's Auth email and is never in a response; it works only for the session it was sent to; 5 wrong tries lock it; it expires after 10 minutes; resends wait 60 seconds and are capped at 5 an hour; a failed email records nothing; signing out ends the verified session; old authenticator factors are removed on verification.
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

1. **Database migration `supabase/migrations/202612010001_open_request_expiry.sql`.** Open (pending or approved) requests now expire one year after submission. Before this, they never expired and kept the requester's name and phone indefinitely. Apply it to the production database through an owner session, as with the earlier migrations. Fresh installs get it from `initial-setup.sql`. **Guardium should confirm the one-year period for open requests** (the PRD only defines the rule for closed requests). Once `RETENTION_ENABLED=true`, this also deletes **approved but never-issued** requests after a year, and with them the record of what that employee is still owed. These appear in Reports → Records near expiry 30 days beforehand, where a hold can keep them.
2. **`public/_headers`:** Content-Security-Policy, framing protection, HSTS and related headers for the static app.
   - `connect-src` names the production Supabase project, `https://iyoeqtiuunvimoxidkuu.supabase.co`. A staging deployment that uses a different Supabase project must change that origin, or sign-in will be blocked.
   - After deploying, check the response headers on `https://staff.guardiumsecurity.com/` and `/request`.
3. **API additions and rules in `src/worker.ts`** (no existing contract changed):
   - security headers on every `/api/*` response;
   - `GET /api/staff/holdings`, which needs inventory or issue access;
   - approval refuses an employee whose end date has passed (HTTP 409).
4. **Service worker cache `guardium-shell-v2`.** Installed devices replace the old shell on their next online visit.

## Emailed sign-in codes (7 December 2026)

Authenticator-app MFA was replaced with a 6-digit code emailed by the Worker, for every account including superadmins, on every sign-in. Supabase Auth has no email second factor, so the Worker issues the codes and records verified sessions in `inventory.verified_sessions`.

- **Accepted risk:** password reset and the sign-in code both go to the same mailbox. Anyone who controls a staff mailbox can take over that account, admins included. The owner accepted this on 7 December 2026. Mitigations: a "password was changed" email after every change, codes bound to one session with a 10-minute life and 5 tries, and every send, rejection and verification in the audit log.
- **Email is now required to sign in.** If Resend is down, the API key expires, the sender domain lapses or the daily sending quota runs out, nobody can finish signing in, superadmins included. Check the Resend plan's daily cap: it's shared with Supabase's password-reset emails if both use the same account.
- **Deploy order:**
  1. Apply **only** `supabase/migrations/202612070001_email_sign_in_codes.sql`. `202612010001_open_request_expiry.sql` stays on hold until Guardium confirms the period.
  2. Set the `RESEND_API_KEY` and `EMAIL_FROM` Worker secrets.
  3. Deploy.
  4. Sign in with an emailed code and confirm it works.
  5. Only then turn off TOTP in Supabase → Authentication → Multi-Factor.

  Deploying before steps 1–2 breaks every sign-in. Turning TOTP off before step 4 locks everyone out of the version still running.
- After deploying, every signed-in device is asked for a code once, because existing sessions aren't in `verified_sessions` yet.

## Still to verify on staging, with real services and synthetic data

These can't be tested locally. They need the real Supabase project, Cloudflare and email.

- [ ] Deploy the build to a staging environment with its own Supabase project, synthetic data and a Turnstile test widget. Update `connect-src` for that project.
- [ ] Sign in as a new staff member: temporary password → personal password → emailed 6-digit code → dashboard. Check the code email arrives within a minute, isn't marked as spam, and contains no links.
- [ ] Reset a password by email: delivery through Resend, then the `/recover` link → emailed code → new password. Confirm the "password was changed" notice arrives.
- [ ] Sign out everywhere from Settings → Staff accounts. The old session must stop working.
- [ ] With an account that had an authenticator: verify an emailed code, then check whether removing the old factor signed that session out. If it did, expect one extra sign-in (or a second reset link on `/recover`) the first time.
- [ ] Submit a genuine Turnstile request on `/request`. Confirm the rate limit returns 429 after 8 requests in a minute.
- [ ] Issue the same SKU from two devices at the same moment. Exactly one succeeds and stock never goes negative. PGlite is a single session, so real row-lock contention can only be tested on real Postgres.
- [ ] Confirm the security headers are present and that browser devtools show no CSP violations during sign-in, Turnstile, the emailed-code step and label printing.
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
