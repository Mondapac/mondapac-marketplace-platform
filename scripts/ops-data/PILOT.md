# The first launch's database (pilot data)

What `scripts\pilot-local.bat build` does to the database on the owner's computer, how to undo it,
and what a person must still replace before the first real sale. The data is
`scenarios/AU/pilot.mjs`; the category tree, attributes and feature sets come from
`config/catalog-seed/AU.json`.

**It deletes everything in the local database.** Run it only on the owner's word. It refuses any
database that is not on this computer.

## What you get

| Part            | Content                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------ |
| Admin           | One active Platform Administrator, with the email you type                                 |
| Seller          | One approved seller, AFG hypermarket, main activity Grocery, one stock location            |
| Products        | 50 published products with prices and stock                                                |
| Categories      | The approved tree of 206 categories                                                        |
| Attributes      | 46 attributes, 9 feature sets, and a feature set with filters on every department          |
| Company details | Business details of MONDA PAC PTY LTD                                                      |
| Languages       | English, with Persian, Arabic, Chinese and Hindi from the release (`config/language-seed`) |
| Storefront      | Home page, menu and Home top: one welcome slide with no end date                           |
| Left out        | Buyers, orders, reviews, promotions, blog posts, sample sellers and files                  |

The admin list also shows a disabled account, "Set-up reviewer". It approved the set-up as the second
person, cannot sign in, and stays because the platform never deletes an account.

## Build

1. `git pull` on `main`.
2. Run `scripts\pilot-local.bat build`.
3. Type the email of the admin account. The script checks it and says what the database holds now.
4. Type `DELETE`. Before that, nothing has changed.
5. The script saves a copy of the current data in `.local\pilot-backups`, reads it back, and only then
   empties the database. If the copy fails, it stops and nothing is deleted.
6. Wait until the "MondaPac operational data" window says Done. It waits out the API's rate limits, so
   it takes several minutes.

If that window is closed or fails: `scripts\pilot-local.bat continue`, with the same email. It closes
the build's windows, starts them again and creates only what is missing.

The window waits up to 15 minutes for the worker, which has to build first. It says so every 30
seconds. If it gives up, look for an error in the "MondaPac worker" window.

Until it says Done, do not run `git pull`, do not open the admin's invitation in Mailpit and do not sign
in to the panel. The build accepts that invitation itself and signs in as that admin: when someone else
accepts it first, the build cannot go on and has to start again (`build`).

The API and the worker run from one build, without a watcher: a change to the code reaches them only
after a new start (`scripts\pilot-local.bat`).

After every start each page of the buyer site and the panels opens slowly the first time, because the
development servers delete the build cache of the run before. With that old cache, Next.js 16.4 can reload an
open page every few seconds after a restart on changed code (`packages/panel-server/src/dev-cache.ts`).

## First sign-in

The accounts have a random password nobody knows. The loader's last step mails a password link to the
admin and to the seller's owner; on this computer the mail is in Mailpit (http://localhost:8025).

1. Open the link sent to the admin's address and choose a password.
2. Sign in at http://admin.localhost:3002. The page says a second link was mailed.
3. Open that link in Mailpit, enter the password, add the key to an authenticator app and save the
   backup codes. With one admin, nobody else can reset a lost phone from the panel.
4. Sign in again with a code from the app.
5. For the seller, open the link sent to `owner@afg-hypermarket.example`, choose a password and sign
   in at http://seller.localhost:3001.

After that the loader refuses to write to this database again.

## Daily use

`scripts\pilot-local.bat` starts everything on the data that is there. Run it after a `git pull` too: it
closes the windows of the last start, runs the new migrations and builds the API again. `scripts\ops-local.bat` refuses
a pilot database and changes nothing.

## Card payments (Stripe test mode)

Off until two Stripe test keys are in `.env`; every start says whether they are on and what is missing.
The steps, the test cards and where it can run: `scripts/stripe-test/PAY-TEST.md`.

Where Stripe does not serve the network, `scripts\pilot-stand-in.bat` starts the same pilot with a stand-in
for Stripe on this computer. It is not Stripe: the same guide says what it covers and what it leaves behind.

## Undo

`scripts\pilot-local.bat undo`, then type `UNDO`. It saves a copy of the pilot's data and brings back
the newest copy taken before a pilot build. Files of old products (photos, documents) are not deleted
by a build, so they are there again. The scripts never delete a copy; remove old folders in
`.local\pilot-backups` by hand.

## The key that seals the panel's keys

`scripts\dev-local.bat` makes `.local\connection-key.txt` once. It seals the keys of outside services that are
saved in the admin panel (Settings > Connections). The copies in `.local\pilot-backups` do not hold it, on purpose. Keep
the file: without it the saved keys cannot be read and are entered again. Never send it to anybody. High-risk
keys, such as a live Stripe key, are refused on this computer.

## Working with one admin

A change in some areas needs a second admin's approval. With one admin it would wait for ever, so the
build switches this review off for people, money, delivery, catalogue and certification. When a second
admin joins, and in any case before the first payout to a seller, switch it on again in the admin
panel under the approval settings.

One rule has no switch: a legal page (Terms, Privacy, Seller terms) and a pop-up go live only when a
second admin publishes them. One admin alone can publish the home page, the slider, the menu and the other
pages.

## Replace before the first real sale

Placeholders in a valid form, not facts. Do not put this database on a public site before they are
replaced: the 50 products are published, so buyers could order them.

- Seller: owner name, sign-in email, phone, ABN and street address.
- Seller terms: the build publishes a page that says it is a sample. No real seller may sign up on it; the
  approved text needs a second admin to publish it.
- Products: every price, stock level, brand, country of origin and milk source.
- Products: photos, ingredients and allergens, where empty.

## Left for later

In the register (`docs/future-enhancements`): legal pages and pop-ups with one admin, and moving the
operational test scenario to the approved category tree.

## Version 1, raw (the base profile)

`--profile base` builds the same set-up with nothing to sell: no seller, product, offer or sample
Seller terms (`scenarios/AU/base.mjs`). It also creates the business activities and switches promotions
and buyer reviews on, which the pilot leaves off. Promotions on also starts the first-order discount.

It runs on an empty database that carries the pilot marker, with the worker's catalog seed on:

1. `node scripts/ops-data/ops.mjs wipe --pilot --confirmed` (it deletes everything in the local database)
2. `pnpm db:migrate`, then start the API and the worker as `scripts\pilot-local.bat` does
3. `PILOT_ADMIN_EMAIL=<address> node scripts/ops-data/index.mjs --profile base`

`Done.` is not the end for the languages: the worker goes on for about ten minutes to write and
publish the four other languages. Wait for `languages.publish` for each of them in its log before you
make a copy with `pg_dump`. A restored copy also needs the two lines on the database's own rights from
`scripts/db/bootstrap-dev.sql` (`REVOKE ALL ... FROM PUBLIC`, `GRANT CONNECT ...`).

No seller can send an application until a person publishes the approved Seller terms. A database built
on a computer is sealed by the local stand-in. A server that uses AWS KMS takes it over with one command:
`docs/security/runbooks/subject-keys-kms.md`, "A prepared database".

## The trial version (the trial profile)

`--profile trial` builds version 1 with ten sample sellers in ten parts of Brisbane, 266 products
and 1004 offers (`scenarios/AU/trial.mjs`, `trial-products.mjs`), a picture on each category that has
products, a department for personal care and a group for soups. Suburbs are real, streets are not. The steps are those of version 1, with the folder of the product pictures added:

`PILOT_ADMIN_EMAIL=<address> TRIAL_PHOTO_DIR=<folder> node scripts/ops-data/index.mjs --profile trial`

The loader looks for every picture before it writes anything. If it stops, run the same command again;
it goes on, and refuses another profile.

The pictures show other companies' packs, so they are never committed: this repository is public. Before
the trial is open to the public, each picture needs the right to use it, or its own replacement. The list
of placeholders above applies to all ten sellers.
