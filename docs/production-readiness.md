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

1. **Database migration `supabase/migrations/202612010001_open_request_expiry.sql`.** Open (pending or approved) requests now expire one year after submission. Before this, they never expired and kept the requester's name and phone indefinitely. Apply it to the production database through an owner session, as with the earlier migrations. Fresh installs get it from `initial-setup.sql`. **Guardium should confirm the one-year period for open requests** (the PRD only defines the rule for closed requests). Once `RETENTION_ENABLED=true`, this also deletes **approved but never-issued** requests after a year, and with them the record of what that employee is still owed. These appear in Reports → Records near expiry 30 days beforehand, where a hold can keep them.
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
