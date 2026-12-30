---
title: Requirements
description: The programs, the accounts and the computer you need before you start.
reviewed: 2026-12-30
sources:
  - package.json#engines
  - docker-compose.yml
  - .nvmrc
---

Read this page before [Local setup](/developers/get-started/local-setup/). It lists what must be on your computer and what you can leave for later.

## Programs

| Program | Version | Why |
| --- | --- | --- |
| Node.js | 24.20 or newer | Runs every app. `pnpm install` refuses an older one |
| pnpm | 10 | Installs the packages. `npm` and `yarn` do not work here |
| Docker | a current version | Runs PostgreSQL, Redis, the mail catcher and the virus scanner |
| Git | a current version | Gets the code |

The exact Node.js version of the team is in `.nvmrc`. With `nvm`, run `nvm install` in the folder of the repository. To install pnpm, run `npm i -g pnpm@10`.

You do not install PostgreSQL or Redis yourself. Docker brings the right versions.

## Your computer

- <i class="i-monitor"></i> **System:** Windows, Linux or macOS. On Windows a `.bat` file does the whole start.
- <i class="i-zap"></i> **Memory:** building the API takes several gigabytes. With 16 GB you can run everything at once. With less, start only the apps you work on.
- <i class="i-package"></i> **Free ports:** 3000 to 3003 for the apps, 5432 for PostgreSQL, 6379 for Redis, 1025 and 8025 for mail.

## Accounts you can leave for later

The platform starts without any of these. The part that needs one says so and stays off.

| Account | You need it when |
| --- | --- |
| Stripe, **test mode** | You try a payment. A live key is refused |
| Mapbox | You work on maps or the address search |
| Google | You work on Continue with Google |
| Amazon Web Services | You work on real emails, or on the AI models |

Never put a real key in a file that Git follows. Keys go into `.env`, which Git ignores, or into **Settings › Connections** in the admin panel.

## Is it ready?

Run these in the folder of the repository:

```bash
node --version
pnpm --version
docker info
```

The first two must match the table above, and the last one must answer without an error.

## If something goes wrong

| You see | What to do |
| --- | --- |
| `Unsupported engine` | Install the Node.js version of `.nvmrc` and open a new terminal |
| `pnpm: command not found` | Run `npm i -g pnpm@10` |
| `Cannot connect to the Docker daemon` | Start Docker and wait until it says that it runs |
| `port is already allocated` | Another program uses the port. Stop it, or stop an old copy with `docker compose down` |
