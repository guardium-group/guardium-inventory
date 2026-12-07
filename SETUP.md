# Guardium Inventory setup

Target origin https://staff.guardiumsecurity.com. Find the Supabase project reference in the project dashboard. Keep the reference workbook local and use synthetic records for testing.

## Account owner checklist

The Supabase project has been identified. Confirm the Cloudflare zone is active, create the Turnstile widget, and confirm who should hold the first superadmin account. Keep passwords, SMTP credentials and private keys in the company password manager. Share only the project URL or project ref and readiness status.

## Supabase

For first-time dashboard setup, open the project SQL Editor and run `supabase/initial-setup.sql` as one query. It includes all six migrations, refuses to proceed if the inventory schema or runtime role already exists, and reports 30 uniform SKUs, zero staff accounts and eight tables with Row Level Security when applied to a fresh database. This is an alternative to applying the separate migration files. If using this path, reconcile Supabase CLI migration history before a future db push.

1. Confirm the existing project is on the Free plan in Canada Central. Save the database password in the company password manager.
2. In Authentication configuration, disable public sign-ups and leave email/password enabled. Set the Site URL to https://staff.guardiumsecurity.com and add https://staff.guardiumsecurity.com/recover to the redirect URL allowlist. For a test project, allow the specific localhost recovery URL used for development.
3. Copy the project URL and publishable key. Keep the Supabase secret key and database credentials in a secret manager. The Supabase secret key is only for staff invitations. Never use a service or database key in a browser variable.
4. Configure custom SMTP using the verified Guardium sender domain and Resend Free credentials. Turn off click tracking on the sender domain and test with a real staff mailbox before rollout.
   - The Worker also sends the 6-digit sign-in codes and password-change notices through the Resend HTTP API, from the same verified domain. Create a Resend API key limited to sending, then set it as Worker secrets (never in chat or in the repo): `npx wrangler secret put RESEND_API_KEY --config wrangler.production.jsonc` and `npx wrangler secret put EMAIL_FROM --config wrangler.production.jsonc` (for example `Guardium Inventory <inventory@guardiumsecurity.com>`).
   - Sign-in verification is the emailed code, issued by the Worker. Any old authenticator is removed from an account the first time it verifies an emailed code. On a project that previously used authenticator apps, turn off TOTP in Supabase → Authentication → Multi-Factor **only after** the emailed-code version is deployed and a sign-in with it has worked (see the deploy order in `docs/production-readiness.md`). A Worker that still checks for authenticators can't sign anyone in once TOTP is off.
   - In Supabase → Authentication → Providers → Email, set the minimum password length to 12.
5. Apply the ordered SQL migrations using an owner connection. Give guardium_worker its own strong password in a secure database administration session. Use an SSL-required connection and the connection details shown under Connect in Supabase and use the dedicated role's username, including the project reference suffix if using Supavisor. Do not use postgres or an owner account for the Worker.
6. In Supabase Auth, create the first superadmin with a verified work email and a temporary password shared securely. Use the Auth user ID to seed inventory.staff through an owner SQL session, setting active and superadmin to true. Verify email/password login and the emailed sign-in code on first login.

After the schema is in place, create a confirmed first admin under Supabase Authentication → Users. For the assisted setup on Windows, run `powershell.exe -NoProfile -File .\scripts\configure-supabase.ps1` from this project folder. Copy the Session pooler URI unchanged, including the password placeholder. Enter the actual database password at the next masked prompt. Use the publishable and secret keys from Supabase Settings → API Keys. The script prompts locally, verifies the private Worker and Supabase schema, creates and validates the restricted login, registers the confirmed Auth user as the first superadmin and uploads a private Worker version with the credentials. It does not attach a domain or activate traffic. Do not paste secrets in chat.


### First sign-in

Generate the confirmed first superadmin’s temporary password in your local PowerShell with `powershell.exe -NoProfile -File .\scripts\issue-first-admin-password.ps1`. The prompt uses the existing Supabase Auth UUID, work email and the project secret API key. The password is displayed locally once and expires after 24 hours. The app requires a personal password change, then a 6-digit code emailed to the work address, before the dashboard. For later staff, a superadmin can create the account under Settings and share the displayed password through an approved private channel. Accounts still in setup can be reissued from Settings. Established accounts use email reset.

## Cloudflare

The guardium-inventory Worker at https://staff.guardiumsecurity.com connects through Hyperdrive using the restricted guardium_worker login, an encrypted origin connection and disabled caching. Confirm the active version in the Cloudflare dashboard. Verify first staff sign-in with the emailed code, a genuine Turnstile submission, email delivery and backup restoration before rollout.

For an existing production deployment, use the reviewed commit from `main`. Keep the active Worker configuration in the ignored `wrangler.production.jsonc` at the project root, including the staff custom domain, production Hyperdrive binding ID and cron schedule. Run `npm run deploy` from that checkout. The tracked `wrangler.jsonc` is for local development and CI.

The assisted setup scripts also use an ignored `guardium-deployment.local.json` with the fields below. Copy the values from the respective dashboards. Set `bootstrapVersionId` only when connecting Hyperdrive to a bootstrap deployment, using the exact version you reviewed.

```json
{
  "supabaseProjectRef": "<project reference>",
  "cloudflareAccountId": "<account ID>",
  "bootstrapVersionId": "<expected bootstrap Worker version UUID>"
}
```

For an empty Workers account, authenticate locally with `npx.cmd wrangler login` and run `npm.cmd run deploy:bootstrap` from this folder. Use this command only for initial setup. It uploads the application to guardium-inventory with the custom domain, workers.dev, preview URLs and cron triggers disabled. Once it appears in the dashboard, configure its secrets. Use the normal deployment command for the live domain after the backend checks pass.

1. Check the zone status for guardiumsecurity.com. If Cloudflare is pending a nameserver update, compare its DNS records with the full existing zone at GoDaddy before switching authoritative nameservers. Preserve the root site, www, mail routing, email authentication and other existing services. If DNSSEC is in use, follow Cloudflare’s migration steps before switching. Once the zone is Active, leave staff DNS unset. The Worker Custom Domain creates the DNS record and certificate when attached.
2. In Cloudflare → Turnstile → Add widget, name it Guardium Inventory. Choose Rest of World if prompted, use Managed mode, and add staff.guardiumsecurity.com as the hostname. Leave pre-clearance off. Save the site key and secret. Keep the public /request path available. A hostname-wide Access policy would block employees without accounts.
3. Deploy the project Worker named guardium-inventory after packaging and Supabase setup checks. Declare staff.guardiumsecurity.com as the Custom Domain in your production configuration. For manual attachment after uploading the app, use Workers & Pages → guardium-inventory → Settings → Domains & Routes → Add → Custom Domain. In Variables and Secrets, set TURNSTILE_SITE_KEY as a normal variable and TURNSTILE_SECRET as a Secret, along with the Supabase bindings in .dev.vars.example. Use synthetic records for the first hosted smoke test.
4. For browser notifications, run the web-push generate-vapid-keys command locally and store the keys as VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY. Set VAPID_SUBJECT to a mailto address owned by Guardium.
5. Run the browser and API smoke tests against synthetic records before importing anything. Confirm the host, HTTPS, recovery redirect and Turnstile reachability.

## Local development and recovery

- Run npm ci, npm test, npm run build, npm run test:browser (Chrome), and npm run dev from this folder.
- Copy .dev.vars.example into the gitignored .dev.vars for local connection settings. Use a synthetic-data project or local Supabase. For a local Hyperdrive override, supply CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE with the test database connection string in the local shell only.
- Production remains separate. Configure daily encrypted logical backups and retain them for 30 days in company-controlled Canadian storage. The included scripts/backup.mjs streams the inventory schema through age encryption. Schedule it with the company backup host and configure DATABASE_BACKUP_URL, GUARDIUM_BACKUP_DIR and GUARDIUM_AGE_RECIPIENT. Back up the Supabase Auth configuration and document identity recovery separately. Test restore to an isolated database, reapply applicable retention changes and verify how staff regain access before opening production. Only then set RETENTION_ENABLED=true.
- Confirm the approved terms, SMTP, staff account recovery and privacy notices before using employee data.

[Cloudflare Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) · [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) · [Supabase SMTP](https://supabase.com/docs/guides/auth/auth-smtp)

[Cloudflare nameserver activation](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/) · [Cloudflare Turnstile widget setup](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/)
