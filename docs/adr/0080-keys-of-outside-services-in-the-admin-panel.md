# ADR-0080: Keys of Outside Services in the Admin Panel

**Status:** Accepted, 2026-12-27 (owner decision). The project owner asked for one admin page for the keys of
outside services (Mapbox, AI, ABN Lookup, Google, Facebook, Stripe, the couriers, email) and said «ساخت» (build)
on 2026-12-26 (design `design/admin/connections/connections-v3-fa.html`, project files). Reviewed on the pull
request that carries this text (reviewers listed there).
**Supersedes in part**, for the services this page declares only: ADR-0026 decision 9 and ADR-0053 decision 2 (keys
stay out of the panel); ADR-0052 decision 3 ("keys never live in the database, a log, the panel or the browser"): a
key may be stored sealed in the database and entered in the panel, but still never lives in a log and is never sent
back to a browser; ADR-0052 decision 9 (a new key needs a restart). CLAUDE.md R7 follows.
**Amended by:** ADR-0086 (2026-12-31; decisions 5.3 and 9.1: a server in live Stripe mode has its Stripe keys from its environment only).
**Applies, without a change:** ADR-0002, ADR-0003, ADR-0006 (outbox), ADR-0008 (boundaries), ADR-0009, ADR-0018.
**Relates to:** FE-234 (a new AI key without a restart: done with the AI services on this page, its PR 4),
`docs/modules/settings/notes.md` (Connections), `docs/design/data/platform.md` section 16,
`docs/security/runbooks/connection-keys-kms.md`, `docs/security/runbooks/leaked-secret.md`.

## Context
- Every key is an environment variable, read once at start. A new or leaked key needs somebody with access to the
  server, and a restart. The owner has neither, and a leaked key cannot wait for one.
- A key in our database is a new thing to lose: a dump, a backup, a log line or an admin account can now give it away.
- Some keys can do no harm (an ABN Lookup GUID). Some move money (a live Stripe key).

## Decision

### 1. What may be kept there
1. A service is **declared in code** (`platform/connections/services/`): its fields, their form, its scope, and which
   of its values are high risk. Nothing else can be saved.
2. **Never in the panel:** database, Redis, KMS, object storage, the virus scanner, our own signing and HMAC keys,
   `AI_KILL_SWITCH`, the Web Push key pair, AI routes, regions and prices.
3. A key never switches a service on. Each service keeps its own switch and its own conditions.

### 2. How it is stored
1. In `platform` tables of its own, never in the ordinary settings table, so no settings list, history or export
   can meet it.
2. Each set of values has a fresh data key. Every field is sealed with AES-256-GCM, bound to the holder (Market or
   whole site), service, set and field, so a value copied to another row or field does not open. The data key is
   stored wrapped only.
3. A service's values are one set: saved, replaced and restored as a whole, never mixed with the server's. A field
   added to a declared service later makes its saved sets unreadable: that release says so, and the set is entered again.
4. The writers of one service wait for each other (a lock per Market and service). The database itself refuses to put a
   set in force that was not confirmed, that ends, that was erased, or that belongs to another service.

### 3. The wrapping key is outside the database
1. **A deployed stack:** an AWS KMS key of its own (`CONNECTION_KEY_WRAPPER=kms`), not the key of personal data,
   with its own purpose in the encryption context. Each stack has its own key, so a copy of one stack's database
   opens nothing on another.
2. **A pilot on one computer:** 32 random bytes in a file outside the database (`file`), made on that computer and
   never copied with the data. Development and test only. Whoever reads that computer's files has the keys, so
   this driver refuses high-risk values. The keys of the couriers are high risk: they book
   for money and reach buyers' addresses. The stand-in of personal data is not used: its key is in the public repository.
3. **Default:** `none`. Nothing can be saved, and the environment counts as before.

### 4. Whole site or one Market
A service says whether each Market has its own set or the whole stack shares one. A shared set is refused on a stack
that hosts more than one Market: a permission of one Market must not change another's. That covers saving, confirming
and restoring. Removing a stored set or marking it as leaked is always possible, from the Market that holds the row. While no
row exists, the environment's value cannot be taken away there either (Connections PR 3): it would go off for all of
them, and could not be saved again. The rest waits for a permission of the whole stack (FE-20261227-connections-stack-permission).

### 5. How a module reads it
1. Through the port `CONNECTIONS`, in its adapter, **at each use**. Never kept in a constructor or a field.
2. The answer comes from memory. Each process reads the versions every 15 seconds and opens a set only when its
   version moved. The server that saved a change uses it at once.
3. **A row always wins over the environment**, a removed one too. Removed, unreadable, or not read yet since
   start: the service is off. It never falls back to the environment, because that value may be the one that was taken away.
4. When the database or the key service does not answer, what a process already holds stays in use and the read is tried
   again every 15 seconds. It does not stay when the store says that it was removed, marked as leaked, or is neither the
   set in force nor the one before it.

5. The buyer site and the panel ask the API for a value their own pages need (the map tokens). They use what their own
   environment holds only while the API says that nothing was ever saved; a failed read counts as "off", never as "not set".

### 6. Going back
1. The set before the last change can be restored for 24 hours. Restoring does not make that time longer.
2. **Leaked** stops the use of the service at once and erases every stored set; nothing can be restored. The
   service's own switch stays where an admin put it, also after a removal: new keys start a service that is still on,
   and the panel says so while it is on without keys.
3. Values that were replaced, removed or never confirmed are erased from the row within an hour after their time. The
   row stays: who, when, and the last four characters. The old bytes, still sealed, stay in the table's files until the next
   vacuum, in the write-ahead log and in backups until those expire, so a leaked key is always revoked at the provider too.
4. A webhook secret needs two values that count at the same time while the provider changes over. For a field declared
   `webhook`, the secret before the last change therefore counts for 24 hours after it, in the signature check only and
   through one method of the port (`signedWith`), which takes a comparison and gives no value out. Which one that is follows
   from the last action:
   - `replaced` or `restored`: the set kept for the restore, until its end. Replacing means "both work"; the panel says so and
     sends an admin whose secret leaked to **Remove key**.
   - the first save: the server's own secret, for 24 hours.
   - `removed` or `leaked`: none. The kept set can be the one that was taken away, so the action is read, never only the set.

   A secret that the change left as it was has none before it. After two changes in a day only the last two count, also
   while the newest set cannot be opened yet. A second field in the set was considered and not taken: an admin
   would have to copy the old secret into it, which the panel cannot show, and a forgotten one would count forever.
   No secret of a service may equal another of its values, now or within those 24 hours.
5. The time of the first event that came signed with a saved secret is kept (`service_connection_events`), so the page can
   say "Waiting for first message": no test can check a webhook secret. A set that keeps the secret keeps the time. Of the
   event itself nothing is kept, and nothing about the server's own secret: it can change without a trace here.

### 7. Who, and what is seen
1. Two protected permissions, `settings.connections.view` and `settings.connections.manage`. No role but Platform
   Administrator has them by default.
2. A change is a **draft** first, sealed, for 15 minutes. The two-step code is given for that draft and the version it
   replaces, and only the admin who wrote it can use it. Restore, remove and "leaked" have a code of their own,
   bound to the service and its version. Refused in an acting-as session.
3. A saved value is **never shown again**. Of a secret or an identifier the last four characters; of a password nothing.
   The one exception is a field declared `public`: a value every visitor's browser gets anyway (a Mapbox map token, an
   OAuth client id) or a plain setting. It is shown whole, with Copy.
4. Every change is a history row, an audit row and a notice in the bell of the admins who may see the page. None of them, and
   no log, event or validation error, holds a value; the request log leaves out every part of this page's addresses that
   could be a pasted key. A test enters known values, runs every command and the clean-up job, and looks for them in the
   answers, logs, audit rows, events, mails and stored rows. No export, list or AI tool reads these tables: only
   `settings` and `platform/connections` may (boundary rules, `CONNECTION_TABLES`).

### 8. The AI keys, and whose account a key belongs to
*(Added 2026-12-27 with the AI services, Connections PR 4. Reviewers on that pull request.)*
1. The keys of the three AI routes (ADR-0052) are services of this page, one per Market: `claude-bedrock`,
   `claude-anthropic` and `mondapac-intelligence`. The AI Gateway asks for a key at each call, so a new one needs no restart.
2. The terms that a route was checked for (no retention, no training) hold for **Mondapac's own account** at the provider,
   and a key does not show whose it is. So a set entered in the panel stays unused until an admin confirms its account, with
   a two-step code of its own. Every new set asks again, and the old one stops at once, not when the new one is confirmed.
   Going back to a set that was confirmed last asks nothing more. The database accepts a confirmation only for the set in
   force, and only as a step of its own.
3. A value in the server's environment needs no confirmation: whoever put it there followed the runbook of the route.
4. A service can say that this server may not use it at all (`offered`). Anthropic's own API is offered only where
   `AI_TEST_ROUTES` names it (ADR-0058), so never in production. Its value in the environment does not count there either, and what is left can only be taken away.
5. **A key lifts no other condition.** Data terms, regions, retirement day, evaluation, the switches and caps of the AI
   Gateway, and `AI_KILL_SWITCH` decide as before. With the checked-in routes AI stays off, whatever is saved (a test says so).

### 9. Stripe
1. **Test mode only.** *(Amended by ADR-0086: a server can be in live mode; the page still takes test keys only.)* No pattern of the page takes a live or a restricted API key, and the server refuses a live one at start
   as before, so no stack holds both. A webhook secret (`whsec_`) looks the same in both modes: there the control is that
   the receiver refuses every event with `livemode: true`. That is why these sets are not high risk and a pilot may keep them. Live keys are a
   change of their own (FE-20261227-connections-stripe-live-keys): a second admin, 72 hours and KMS.
2. **Two services.** `stripe`, for the whole site: the secret key, the publishable key and the payment method
   configuration, which must be of one account and so are one set. `stripe-webhooks`, one per Market: the secret of the
   platform's own endpoint and that of the Connect endpoint. The secret tells the two endpoints apart, so the values may not be
   equal, also not to the ones that count for 24 hours more.
3. **Only our own account.** The test asks Stripe whose the secret key is and compares it with `STRIPE_ACCOUNT_ID` of the
   server's environment, which no admin can change; another account is refused. For Stripe that test cannot be
   skipped (`mustAnswer`): without an answer nothing is saved or restored. Production without `STRIPE_ACCOUNT_ID` keeps no
   set (`canSave`), nor does a stack whose environment nobody named; a named development or test stack may, unpinned, because no
   real money moves with a test key. The
   publishable key cannot be compared: Stripe documents no way to ask (FE-20261227-connections-stripe-publishable-key-check).
4. Everything that calls Stripe reads the key at each call (`platform/stripe/stripe-keys.ts`): checkout, refunds, disputes,
   sellers' accounts, transfers. Without a key, or with one that Stripe no longer takes (401;
   for a payment or refund also 403), they answer "unavailable", never "refused": a refund waits and is sent again with the same
   idempotency key when there is a key. That lasts 23 hours (Stripe forgets idempotency keys after 24); then a person must act.
   Sending a transfer is the exception: without a usable key it was not made, so that payout is refused and runs again. A failed
   payment event is tried 12 times, about 3.5 hours.
   Only the adapters that call Stripe may import the module (boundary rule `stripe-keys-only-in-the-stripe-adapters`).
5. **The buyer site asks the API** (`GET /checkout/card-form`, anonymous) for the two public values, so both sides use one
   account at all times. Its own environment counts only while the API says that it knows none (`unknown`). After an admin took the keys
   away the answer is `off`, and no answer from the API counts as `off` too: no card fields, and Pay is blocked. A live key in an answer is refused there too.

What a service may declare about saving, in the order the page asks:

| Declaration | Question | Used by |
| --- | --- | --- |
| `highRisk` | May this vault keep it? | couriers |
| `canSave(config)` | Does this server know enough to judge the values? | `stripe`: `STRIPE_ACCOUNT_ID` |
| `mustAnswer` | Must the test have an answer? (needs a `probe`) | `stripe` |

## Consequences
- The owner can add, replace or take away a key without a server or a release.
- Whoever can run code in the API process can read the keys in use, as with environment variables. This protects
  a copy of the database, not a server that was taken over.
- One admin account with its authenticator can change a key. For values that move money that is not enough: a live
  Stripe key also needs a second admin and 72 hours, and is its own PR (the penetration test it waited for is passed, ADR-0086).
- For at most 15 seconds two servers can use different keys. A provider key that was replaced should be revoked after that.
- With a KMS key configured, the API and the worker check it at start and **do not start** when it is missing, disabled or
  not reachable, as for personal data. A process that already runs goes on with what it holds.
- A lost wrapping key makes every saved set unreadable. The services go off, and the keys are entered again; no data is lost.

## Alternatives considered
- **AWS Secrets Manager or Parameter Store.** Needs AWS, which is paused, and an own way to change a key on a pilot.
  The vault is behind one class, so this can come later.
- **The key service of personal data.** One key for a person's life, erased with the person; its KMS policy names
  that purpose. Sharing it would let one role open both.
- **An encrypted column in the ordinary settings store.** Its values are listed, compared, exported and reverted by
  generic code. One forgotten place would show a key.
- **A password-derived wrapping key.** Somebody has to type it at each start.
