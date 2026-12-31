# Runbook: leaked secret or service key

Part of [incident-response.md](../incident-response.md).

## Trigger and signals

- GitHub secret scanning alert (to be turned on in the repository settings by john; part of SOC package 4).
- A key, token, password or webhook secret seen in code, a commit, a log, a ticket, chat or a screenshot.
- Provider notice (for example Stripe) about a leaked key.
- Unexpected use of a key: unknown API calls, webhooks with valid signatures from an unknown source.

## Severity

S1 for a Stripe key, database credential, admin credential, or any key that moves money or reads customer data. S2 for a low-impact key (for example an analytics key). The incident commander for S1 is Ali.

## Automatic actions

GitHub alert only (once secret scanning is on). No automatic revoke. Alert delivery to the on-call person is planned in SOC package 2; until then, whoever reads the GitHub alert calls the on-call person.

## Secrets that exist in the code today

Names only, set as server environment secrets, never in the repository:

| Secret (env name) | What it protects | Where to rotate |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | Stripe API; real money with `STRIPE_MODE=live` ([stripe-live.md](stripe-live.md)) | Stripe dashboard, API keys |
| `STRIPE_WEBHOOK_SECRET` | Signature check of Stripe webhooks, one per Market endpoint | Stripe dashboard, webhook endpoint of the Market |
| `STRIPE_CONNECT_WEBHOOK_SECRET` | Signature check of Stripe Connect webhooks | Stripe dashboard, Connect endpoint |
| `MONDAPAC_DRIVE_API_KEY` (per Market, `AU=...`) | Calls to Mondapac Drive | Drive admin; `<Drive key rotation procedure>` |
| `MONDAPAC_DRIVE_WEBHOOK_SECRET` (per Market, `AU=...`) | Signature check of Drive webhooks | Drive and the server, see step 5 |
| Throttle key secret (identity sign-in counters), `<confirm env name; not in .env.example>` | Keys of sign-in rate counters | Server secret store; rotating only resets counters |
| Uber Direct, Zoom2u secrets | `<not in code yet; confirm when those carriers are integrated>` | Provider console |
| `DOORDASH_DEVELOPER_ID`, `DOORDASH_KEY_ID`, `DOORDASH_SIGNING_SECRET` (per Market, `AU=...`) | Signs the per-request JWT sent to DoorDash Drive | DoorDash developer portal (rotate the key, then update the env) |
| Keys saved in the admin panel (Settings > Connections, ADR-0080) | Sealed in the database; a saved key wins over the environment | The page: Leaked, then the provider, then a new key |
| `GOOGLE_SIGN_IN_CLIENT_SECRET` | Buyer sign-in with Google | Google Cloud, Google Auth Platform, Clients: add a new secret, then delete the old one |
| `FACEBOOK_SIGN_IN_APP_SECRET` | Buyer sign-in with Facebook | Meta for Developers, the app, App settings, Basic: Reset. Keep the App ID, or every Facebook link breaks |
| `CONNECTION_KEY_FILE` (pilot), `CONNECTION_KEY_KMS_KEY_ARN` (stacks) | Opens every key saved in the panel | See "A key saved in the admin panel" |
| Database credentials, session and encryption secrets, SMS provider keys | `<confirm env names in the deployment config; no host chosen yet>` | Provider or host secret store |
| Amazon SES access key; `MAIL_BLOCK_HMAC_KEY_K1` to `_K3` | Sends the site's email (kept only in Settings > Connections); marks of blocked addresses | [amazon-ses.md](amazon-ses.md): "A leaked access key", "The keys of the marks" |

## Human steps

1. Acknowledge. Do not copy the secret into chat or the log; write its name only.
2. Revoke at the provider at once. Do not wait to find out whether it was used. Create the new secret.
3. Put the new secret in the server secret store (nothing is deployed yet; the store depends on the host chosen), restart or redeploy the affected service, and confirm it works.
4. Remove the secret from where it leaked: delete the file or message, and if it was committed, treat the secret as public forever. History rewriting is optional and never replaces rotation.
5. Webhook secrets: Stripe and Drive can sign with an old and a new secret during rotation (the Drive check accepts several `v1` signatures). Create the new secret at the provider, deploy it, then remove the old one. A signature failure spike right after means the app and provider disagree on the secret.
6. Check for use of the old secret: provider logs (Stripe dashboard events and API logs), unexpected charges, refunds, payouts, new webhook endpoints, new API keys. Check the audit trail for the same window.
7. If the secret gave access to customer data, start [customer-data-breach.md](customer-data-breach.md). If it was a Stripe live key, also [payment-fraud.md](payment-fraud.md).
8. Record the rotation in the incident log (name, time, who). A secret rotation done at a provider is an emergency action: write actor, reason and target in the log; the app writes the audit event only for actions done through it.

## A key saved in the admin panel (ADR-0080)

1. In **Settings > Connections**, open the service, select **Remove key**, then **It leaked**. It goes off on every server
   within 15 seconds, every stored set is erased, and the environment's value stays ignored. ABN Lookup too: since
   Connections PR 2 the sellers module reads its key only through the port `CONNECTIONS`. Without the page:
   `POST settings/admin/connections/<service>/leaked`.
2. Revoke the key at the provider. Do this also when the page says it is erased: database backups can still hold the
   sealed set, and a leaked key works outside our site.
3. Enter the new key. Changing the environment variable alone does nothing while the panel has a row for the service.
4. Look at the history of the service, the audit rows `settings.connection.changed` and `settings.connection.drafted`, and
   the notices in the bell. A change that nobody made means an admin account was taken over.
5. **The wrapping key itself leaked** (the pilot's file, or use of the KMS key by somebody else): revoke every key saved in the
   panel at its provider, mark each as leaked, replace the wrapping key, restart, then enter new keys. The old sets cannot be
   opened with the new one. On the pilot, delete `.local/connection-key.txt` first: `scripts/connection-key.mjs` never
   changes an existing file, it says "Kept the existing key".

## Verification

1. Old secret refused by the provider.
2. New secret in use; webhooks verify; checkout test passes (on a server in live mode: one small real purchase, then its refund).
3. Secret scanning shows the alert resolved.
4. No suspicious activity for 24 hours.

## Close-out

Postmortem: how did it get there? Actions: add the pattern to scanning, move the secret to the store, review who has access. Closing needs Hassan's sign-off for S1.
