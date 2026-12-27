# ADR-0080: Keys of Outside Services in the Admin Panel

**Status:** Accepted, 2026-12-27 (owner decision). The project owner asked for one admin page for the keys of
outside services (Mapbox, AI, ABN Lookup, Google, Facebook, Stripe, the couriers, email) and said «ساخت» (build)
on 2026-12-26 (design `design/admin/connections/connections-v3-fa.html`, project files). Reviewed on the pull
request that carries this text (reviewers listed there).
**Supersedes in part:** ADR-0026 decision 9 and ADR-0053 decision 2 (keys stay out of the panel), ADR-0052
decision 3 (the key's secret name is present) and decision 9 (a new key needs a restart): for the services this
page declares only. CLAUDE.md R7 follows.
**Applies, without a change:** ADR-0002, ADR-0003, ADR-0006 (outbox), ADR-0008 (boundaries), ADR-0009, ADR-0018.
**Relates to:** `docs/modules/settings/notes.md` (Connections), `docs/design/data/platform.md` section 16,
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
3. A service's values are one set: saved, replaced and restored as a whole, never mixed with the server's.

### 3. The wrapping key is outside the database
1. **A deployed stack:** an AWS KMS key of its own (`CONNECTION_KEY_WRAPPER=kms`), not the key of personal data,
   with its own purpose in the encryption context. Each stack has its own key, so a copy of one stack's database
   opens nothing on another.
2. **A pilot on one computer:** 32 random bytes in a file outside the database (`file`), made on that computer and
   never copied with the data. Development and test only. Whoever reads that computer's files has the keys, so
   this driver refuses high-risk values. The stand-in of personal data is not used: its key is in the public repository.
3. **Default:** `none`. Nothing can be saved, and the environment counts as before.

### 4. Whole site or one Market
A service says whether each Market has its own set or the whole stack shares one. A shared set is refused on a stack
that hosts more than one Market: a permission of one Market must not change another's. It waits for a permission of
the whole stack (FE-20261227-connections-stack-permission).

### 5. How a module reads it
1. Through the port `CONNECTIONS`, in its adapter, **at each use**. Never kept in a constructor or a field.
2. The answer comes from memory. Each process reads the versions every 15 seconds and opens a set only when its
   version moved. The server that saved a change uses it at once.
3. **A row always wins over the environment**, a removed one too. Removed, unreadable, or not read yet since
   start: the service is off. It never falls back to the environment, because that value may be the one that was taken away.
4. When the key service does not answer, what a process already holds stays in use, unless the store says that it was
   removed, marked as leaked, or is no longer the set before the current one.

### 6. Going back
1. The set before the last change can be restored for 24 hours. Restoring does not make that time longer.
2. **Leaked** switches the service off and erases every stored set at once; nothing can be restored.
3. Values that were replaced, removed or never confirmed are erased from the row within an hour after their time. The
   row stays: who, when, and the last four characters. Database backups keep what they held until they expire, so
   a leaked key is always revoked at the provider too.

### 7. Who, and what is seen
1. Two protected permissions, `settings.connections.view` and `settings.connections.manage`. No role but Platform
   Administrator has them by default.
2. A change is a **draft** first, sealed, for 15 minutes. The two-step code is given for that draft and the version it
   replaces, and only the admin who wrote it can use it. Restore, remove and "leaked" have a code of their own,
   bound to the service and its version. Refused in an acting-as session.
3. A saved value is **never shown again**. Of a secret or an identifier the last four characters; of a password nothing.
4. Every change is a history row, an audit row and a notice in the bell of the admins who may see the page. None of them, and
   no log, event, job or validation error, holds a value. Tests look for a known value in all of these places.

## Consequences
- The owner can add, replace or take away a key without a server or a release.
- Whoever can run code in the API process can read the keys in use, as with environment variables. This protects
  a copy of the database, not a server that was taken over.
- One admin account with its authenticator can change a key. For values that move money that is not enough: a live
  Stripe key also needs a second admin and 72 hours, and waits for the penetration test (its own PR).
- For at most 15 seconds two servers can use different keys. A provider key that was replaced should be revoked after that.
- A lost wrapping key makes every saved set unreadable. The services go off, and the keys are entered again; no data is lost.

## Alternatives considered
- **AWS Secrets Manager or Parameter Store.** Needs AWS, which is paused, and an own way to change a key on a pilot.
  The vault is behind one class, so this can come later.
- **The key service of personal data.** One key for a person's life, erased with the person; its KMS policy names
  that purpose. Sharing it would let one role open both.
- **An encrypted column in the ordinary settings store.** Its values are listed, compared, exported and reverted by
  generic code. One forgotten place would show a key.
- **A password-derived wrapping key.** Somebody has to type it at each start.
