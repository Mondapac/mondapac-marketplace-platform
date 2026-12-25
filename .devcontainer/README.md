# Running the platform in GitHub Codespaces

This folder starts the whole platform in one codespace: the API, the worker and the photo studio
worker, the seller and admin panels, the buyer site, PostgreSQL 17, Valkey 8 (the rate-limit
counters, as in production) and Mailpit, on the **operational test data** (`scripts/ops-data`).
It changes no application code; it is the Linux twin of `scripts/ops-local.bat`.

## Create the codespace

1. On GitHub: **Code -> Codespaces -> ... -> New with options**.
2. Branch: `main` (or the branch you want to test). Machine type: **4-core** (16 GB RAM). The
   config asks for 4 cores; with everything running the app container uses about 5 GB of RAM.
   Optional: the page offers the Stripe test secrets (next section); leave them empty to skip.
3. **Create codespace**. The first start takes about 5 minutes: it pulls the images, runs
   `pnpm install`, applies every migration and writes the local Market config
   (`.devcontainer/setup.sh`). Then `.devcontainer/start.sh` starts the apps; the API needs about
   one more minute to build.
4. On the first start the operational test data loader builds the whole marketplace through the
   API in the background (admins, catalogue, 22 sellers, 107 products, the storefront content;
   with Stripe also 30 buyers, 33 paid orders and reviews). It takes about 10 to 20 minutes:
   `tail -f .local/logs/ops-data.log` shows it, and it ends with `Done`. The sign-in names and
   the password are in `scripts/ops-data/README.md`; every sign-in code arrives in Mailpit.

## Stripe test mode (optional)

Card payments, and the paid orders and reviews of the test data, need a Stripe **test** account.
Add two Codespaces secrets for this repository (GitHub: **Settings -> Codespaces -> Secrets**, or
on "New with options"): `STRIPE_SECRET_KEY` (`sk_test_` or `rk_test_`) and
`STRIPE_TEST_PUBLISHABLE_KEY` (`pk_test_`). A live key is refused. On the next start, `start.sh`
makes or finds the cards-only payment method configuration and the webhook signing secrets of this
codespace (kept in `.local/codespace/stripe.env`, mode 600, never committed), switches refunds on
in the local Market file and runs the loader again for the orders and reviews. Stripe cannot
reach the codespace: `scripts/stripe-test/forward-events.mjs` (log: `stripe-events.log`) brings the
test events of the orders people pay for to the local webhook, and the loader posts those of its own.
How to try a payment by hand, with the test cards: `scripts/stripe-test/PAY-TEST.md`. Secrets reach the API, the worker and the loader only; the panels and the buyer site get the
publishable key and the configuration id.

A free personal account has 120 core-hours and 15 GB-months of storage per month, so a 4-core
codespace runs for about 30 hours a month. Stop it when you are not using it
(**Codespaces -> ... -> Stop codespace**; it also stops itself after 30 idle minutes by default).
A stopped codespace keeps the database; starting it again runs `start.sh` again.

## Open the apps

The panels only answer on the host names they are configured for (`PANEL_HOSTS`, ADR-0034), so
open them through a port forward to your own computer, not through the `*.app.github.dev`
links:

- **VS Code desktop** (Codespaces extension, "Open in VS Code Desktop"): the ports are forwarded
  to `localhost` on your computer automatically. Or
- **GitHub CLI** on your computer:
  `gh codespace ports forward 3000:3000 3001:3001 3002:3002 3003:3003 8025:8025`

Then, in your browser:

| App          | Address                           |
|--------------|-----------------------------------|
| Seller panel | http://seller.localhost:3001      |
| Admin panel  | http://admin.localhost:3002       |
| Buyer site   | http://storefront.localhost:3003  |
| API          | http://localhost:3000/health, Swagger at http://localhost:3000/docs |
| Mailpit      | http://localhost:8025 (all mail the platform sends) |

## Share it with the team (public https addresses)

```
bash .devcontainer/share.sh on
```

This opens Cloudflare quick tunnels (no account needed) and prints four addresses, for example
`https://<random-words>.trycloudflare.com`: seller panel, admin panel, buyer site and the API
(the buyer site loads product photos from it). Anyone with an address can open it; send them
only to the team. The command also switches the apps to those addresses (allowed origins, mail
links, signed client address with keys made for this codespace) and runs the panels and the
buyer site as production builds, so there is no hot reload while sharing.

- `bash .devcontainer/share.sh urls` prints the current addresses.
- `bash .devcontainer/share.sh off` closes the tunnels and goes back to `*.localhost`.
- The addresses change every time the codespace starts again (and after `seed.sh`); run
  `share.sh urls` and send the new ones.
- Mailpit is not shared: it holds every sign-in and verification code. Read it yourself through a
  port forward and pass a code on when someone needs it.
- The codespace must be running for the addresses to work; it stops after 30 idle minutes by
  default (raise the idle timeout in your GitHub Codespaces settings, up to 240 minutes).

Why not the `*.app.github.dev` links from the **Ports** tab: the Codespaces proxy hands the app
`Host: localhost` and rewrites the browser's `Origin` to `http://localhost:<port>`, so the panels
cannot match their host (`PANEL_HOSTS`) and refuse the sign-in. Those links are fine for Swagger
and, outside sharing, for the buyer site's sample data.

## Day to day

- Logs: `.local/logs/<api|worker|photo-worker|seller|admin|web|ops-data>.log` (for example
  `tail -f .local/logs/api.log`).
- Stop the apps: `bash .devcontainer/stop.sh`; start them again: `bash .devcontainer/start.sh`.
- After pulling new code: `bash .devcontainer/stop.sh`, `pnpm install`, `pnpm db:migrate`, then
  `bash .devcontainer/start.sh` (the data stays, as `scripts\ops-local.bat update`).
- Today's activity on the test data (shelves filled, special prices renewed, new orders with
  Stripe): `node scripts/ops-data/refresh.mjs`, as `scripts\ops-local.bat refresh`.
- The older demo data (`bash .devcontainer/seed.sh`) is only for a codespace made before the
  operational test data; on one that has it, `seed.sh` refuses (the two share the database).
  To start over from empty, delete the codespace and create a new one.
- Database shell: `psql postgresql://mondapac_migrator:mondapac_migrator@localhost:5432/mondapac`.

## What is not configured

Everything that needs a real key stays off, exactly as with `.env.example` (Stripe test payments
only with the secrets above): Mapbox address lookup and map, Google sign-in, the AI assistant and description
writer, couriers (Mondapac Drive, Uber Direct, Zoom2u, DoorDash, Australia Post), S3 (photos are
stored on disk in `.object-store/`), ClamAV and the photo studio's cutout engine
(`PHOTO_CUTOUT_ENGINE` unset; the photo studio worker runs every other step). To try one, add its variables to `.env` (or
`apps/<app>/.env.local`) in the codespace, or store them as Codespaces secrets in your GitHub
settings, and restart the apps. Never commit them.
