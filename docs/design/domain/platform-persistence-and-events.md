# Platform persistence and events — UnitOfWork, market guard, outbox, relay, scheduler, `APP_ROLE`

**Author:** Mohammad (software-architect) — 2026-10-03
**Status:** Approved at G2, 2026-10-03 (Ali, Hassan). Open: PH4.
Reviews applied: Ali (cto: PA1 to PA8, 16 a) and Hassan (security-tester: his findings 1, 8 and 10,
in 3.1 and 4, read the same as in the identity design).
**Ground truth:** `docs/design/domain/platform-foundations.md` ("foundations" below: sections 3.6,
3.7, 4, 5, 6.4, 8; inputs I4, I5, I7, I14, I15); ADR-0003 (decisions 2, 3, 7), ADR-0004
(decisions 3 to 5, 7), ADR-0005 (decisions 5, 6), ADR-0006 (all), ADR-0008 (decisions 2, 5, 6),
ADR-0009 (decision 6), ADR-0014, ADR-0015 (decisions 1 to 5), ADR-0018 (decisions 2 to 4),
ADR-0020; ADR-0021 (Node minimum 24.15; 24.20.0 since 2026-10-07) and ADR-0023 (platform amendments from identity G2),
reserved on the board and written by Ali in parallel; `docs/design/data/platform.md` (section
1); `docs/modules/identity/brief.md` (sections 5, 6, 11); the code on branch
`docs/identity-g2-design` (`apps/api/src/platform/persistence/`, `platform/config/app-config.ts`,
`main.ts`, `app.module.ts`, `prisma/`, `scripts/check-prisma-boundaries.mjs`,
`apps/api/.dependency-cruiser.cjs`, `apps/api/test/db/`).

## 1. Scope

A design, not an implementation: a signature appears only where it is the contract, SQL only
where the query shape is. It covers the platform infrastructure that ADR-0015 decision 3 makes
land with identity's slice 1, built as four PRs, 1a to 1d (PA8); 1d, customer registration, is the
first slice that emits an event.

- **Decided here:** the UnitOfWork (3), the `market_id` guard (4), the outbox (5), the relay and
  the event bus (6), the scheduler (7), `APP_ROLE` (8), the "model to owning module" rule (9), the
  aggregate version (10), the query-side inputs to the data design (11), placement and tests.
- **Not here:** the audit writer, the seal table and the sealer (their own design before slice 6,
  ADR-0015 decision 1); the internals of `SubjectKeyService` (foundations 4); the access-rule
  mechanism (foundations 6.4); anything of `identity`'s domain. For the first three this document
  fixes only how they meet the transaction (3.3, 3.4).
- **Contract with `docs/design/domain/identity.md`** (aligned 2026-10-03: see its 14.0):

| This document provides | The identity design decides |
|---|---|
| `UnitOfWork.run` and its commit rule (3.1); the nesting order (3.4) | Which use cases are read-only or serialisable; the access-rule mechanism (I2) |
| `PrismaService.tx(market)` and the guard (3.3, 4) | Its repositories and tables; every query carries the Market |
| `defineEvent`, `OutboxWriter.append`, who stamps what (5) | Its event catalogue: types, aggregate types, payload fields |
| `JobDefinition` and the runner (7) | Its jobs, their intervals and slices |
| The version convention and `StaleAggregateError` (10) | Its aggregates; the 409 codes inside the API error format (I12) |

Numbering: **PA** Ali, **PH** Hassan, **PN** identity, **PK** Kazem (in 16); **PM** Mojtaba (11).

## 2. ADR-0015 decision 3, the rows covered

| Row (as numbered in foundations 2) | Item | Designed in | Lands |
|---|---|---|---|
| 1 (part) | `DomainEvent` | Envelope: foundations 3.6. Stamping, `PendingEvent`, `defineEvent`: 5 | Slice 1b |
| 4 (part) | Entry adapters for jobs and consumed events | 7; 6.4 | Job adapter: slice 1b. Event adapter: slice 3, with the consume side (6.5) |
| 5 | UnitOfWork | 3 | Slice 1a |
| 5 | Outbox and relay | 5, 6.1, 6.2 | Slice 1b |
| 5 | Event bus | 6.3 to 6.5 | Port and publish path: slice 1b. Delivery to subscribers: slice 3, the first subscription (identity's mail handlers; PA1) |
| 5 | Scheduler | 7 | Runner: slice 1b. First job: slice 2 (`identity.purge-expired`; PN4) |
| 5 | `APP_ROLE` | 8 | Slice 1b |
| 6 | `market_id` Prisma query guard | 4 | Slice 1a, no later than the first repository on a market-scoped model |
| 7 | "Model to owning module" rule | 9 | Slice 1a, no later than the first module-owned Prisma model |

## 3. UnitOfWork
### 3.1 Port and guarantees
```ts
type UnitOfWorkOptions = { readOnly?: boolean; isolation?: 'serializable'; timeoutMs?: number };
interface UnitOfWork {
  run<T, E>(
    market: MarketContext,
    work: () => Promise<Result<T, E>>,
    options?: UnitOfWorkOptions, // defaults: read-write, READ COMMITTED, 5000 ms (at most 30000)
  ): Promise<Result<T, E>>;
}
```
| # | Guarantee |
|---|---|
| 1 | **One transaction, one connection (read-write units).** Everything `work` does through `PrismaService.tx` (3.3) runs in one Prisma interactive transaction (ADR-0004 decision 5 as amended by ADR-0025; read-only units: row 9). Verified: one backend process serves every statement, and nothing is visible outside before commit |
| 2 | **Opened for one Market.** `run` throws on a `MarketContext` that was not minted (foundations 3.7, C2). The guard compares every query with this Market (4) |
| 3 | **Commit rule.** `ok` commits. `err` commits nothing and is returned unchanged (the recommendation of I4, adopted). An exception commits nothing and is rethrown. There is no partial commit. A refusal that must leave a trace (a failed-attempt counter) is therefore an `ok` outcome inside the unit, which the use case turns into its own error after the commit (PN1) |
| 4 | **No nesting.** `run` inside an open unit throws `NestedUnitOfWorkError`: no join, no savepoint, no second transaction. A facade call never joins the caller's transaction (ADR-0004 decision 5), and an inner transaction waiting for a second pooled connection starves the pool (verified: `P2028` after the wait limit with a pool of one) |
| 5 | **Work is short and repeatable.** No password hashing, no HTTP or mail call, no facade call and no model call inside `work`: a connection is pinned for its whole duration and `work` may run again (row 7). A use case does slow work and facade reads first, then opens at most one read-write unit for its change. Two kinds of unit may come before that one. A read-only unit, when the slow work needs stored data (a mail handler: read, send, then record). And, where attempts are counted, one short **reservation unit** before the verification (Hassan, finding 1): it increases every attempt counter that applies (`attempts + 1 … RETURNING`) and refuses at the threshold, so nothing is hashed for a refused attempt; the unit after the check releases the reservation on success. A challenge's attempt is reserved the same way, `UPDATE … WHERE attempts < 5`, before the code is checked. N parallel requests therefore get no more guesses than the threshold (identity design 6.3, 6.8). The write unit re-checks what was read, through the version (10) |
| 6 | **Isolation.** READ COMMITTED, PostgreSQL's default. `run` passes no `isolationLevel` for it, so Prisma sends no `SET TRANSACTION` (spike 6: about 0.6 ms of Node CPU saved per unit). That makes the default a deployment fact (ADR-0025), checked twice: at boot, `DatabaseProbe`, as the API login role, reads `SHOW default_transaction_isolation` and refuses to start unless it is `read committed`; a `test:db` case asserts `current_setting('transaction_isolation')` inside a default unit, run as the application role. `isolation: 'serializable'` passes `isolationLevel: Serializable`. Invariants are protected by the version column (10), by unique constraints and, where an invariant spans rows (R3's "last admin"), by `isolation: 'serializable'` declared by that use case. PostgreSQL detects conflicts only among serializable transactions, so the writers of what such an invariant counts must be serializable as well. For identity (Hassan, finding 8; identity design 5.5): **every** use case that writes `role_assignments`, `seller_memberships.state` or `accounts.status`, inserts and deletes included (sign-up, invitation acceptance, assign, remove, disable, re-enable, erasure, the unverified purge), runs serializable too, and a test asserts each one's isolation |
| 7 | **Retry.** On a serialisation failure (SQLSTATE `40001`) or a deadlock (`40P01`), at a statement or at commit, a read-write `run` rolls back and runs `work` again: four attempts in all, a short random pause between them whose range doubles after each attempt (5–55, 5–105, 5–205 ms); after the fourth it throws `TransactionConflictError` and nothing is committed. A lock timeout (`55P03`, the login role's `lock_timeout`, PK1) is not retried, because the unit has already waited 3 s: `run` rolls back and throws `TransactionConflictError` at once. `TransactionConflictError` carries the SQLSTATE and nothing else (12.3). Nothing else is retried or converted; a statement timeout (`57014`) stays a database error (10). The classifier reads the SQLSTATE in exactly two places: `meta.driverAdapterError.cause.originalCode` of a `PrismaClientKnownRequestError`, and `cause.originalCode` of an error whose `name` is `DriverAdapterError` (the two shapes of 14). It walks no nested cause and never decides from a Prisma code alone (`P2034`, `P2010`); `40001` raised through raw SQL arrives as `P2010` (Mojtaba) and is classified by its SQLSTATE. Each attempt is a fresh transaction with its own store (3.2); `work` reloads what it changes, so nothing loaded or changed in memory during a failed attempt carries into the next. A repository's error mapping (10, creation races) maps constraint names only and rethrows anything the classifier would retry |
| 8 | **Timeouts.** At most 2 s to obtain a connection: Prisma's `maxWait` for a transaction, and the pool's `connectionTimeoutMillis` (2000, set in `PrismaRoot` through `poolConfigOf` with an explicit `max` that Kazem sizes) for every statement, so pool exhaustion fails fast in a read-only unit too. The database test harness alone passes a longer wait (`TEST_CONNECTION_WAIT_MS`, 10 s; owner decision 2026-10-20); the application, relay, dispatcher and job lock always use 2 s, and the pool-exhaustion db spec pins 2 s. 5 s for a read-write unit (Prisma's default; both written down as platform constants); a read-only unit has no unit timeout, only the statement bound (PK1); `timeoutMs` raises the second to at most 30 s. Prisma's timeout does not interrupt a running statement (verified): the statement finishes, then the unit fails with `P2028` and rolls back. The hard bound is therefore set in the database (PK1) |
| 9 | **Read-only (ADR-0025).** With `readOnly: true`, `run` opens no transaction: it opens the store (3.2) with the Market, the read-only flag and the guarded client, runs `work` once, and sets the store's `closed` flag in its `finally`. The guard refuses every write and the platform writers refuse to run; write refusal, Market equality and the refusal of nesting come from the store and the guard, not from a transaction. `tx(market)` returns model delegates only (3.3). `isolation` or `timeoutMs` with `readOnly` is refused; nothing is retried, but a conflict code becomes `TransactionConflictError` as in row 7. Statements may run on different pooled connections, each with its own snapshot, bounded by `statement_timeout` (PK1) and the 2 s connection bound (row 8). So nothing relies on session state or on one snapshot across statements, and no security decision does: revocation, suspension and ownership are re-checked in the body's read-write unit (R6; 3.4 row 3). A write the gate needs (the once-a-minute `lastSeenAt`) runs in its own short read-write unit, never inside the read-only one. A read needing one snapshot across statements needs a new option with its own design and review. Sets nothing in the database (no `SET`, no `set_config`) |

### 3.2 What `AsyncLocalStorage` carries
One `AsyncLocalStorage`, owned by `platform/persistence/` (ADR-0004 decision 5). Its store is the
open unit and nothing else: the client the unit uses (the transaction client, or for a read-only
unit the guarded base client; ADR-0025), the `MarketContext` the unit was opened with, the
read-only flag, and a `closed` flag that `run` sets in its `finally`. No actor, no correlation id, no `CallContext`, and no accessor for
modules: the Market in the store is what the guard and `tx(market)` compare against, never where
business code reads its Market (foundations 5.2, option A stands; PA4). `run` calls `work` as `$transaction((tx) => storage.run(store, async () => await work()))`: the
`await` sits inside the callback given to `storage.run`, not after it. A Prisma query is lazy: it
runs in the async context where it is awaited, not where it was created (verified in this design and
again in spike 6). Each attempt of 3.1 row 7 builds a new store around its new transaction client. A
query that escapes the scope meets no open unit, and a query awaited after `run` has returned meets
a closed one (a promise created inside the scope keeps the store); the guard refuses both, so the
failure is closed.

### 3.3 Who obtains the transaction, and how
`PrismaService extends PrismaClient` cannot stay: a client with `$extends` applied is not an
instance of the class, and its transaction client is a different type (both verified). Two
providers replace it:

| Provider | Holds | Visible to |
|---|---|---|
| `PrismaRoot` | The base client, without the guard | `platform/persistence/` only. `PersistenceModule` does not export it, so Nest cannot inject it elsewhere (foundations 10) |
| `PrismaService` | The guarded client; one method, `tx(market: MarketContext): MarketTransaction` | Module `infrastructure/` and `platform/persistence/` |

`tx(market)` returns the open unit's client: the transaction client in a read-write unit; in a
read-only unit a frozen object (or Proxy) exposing the model delegates only, with no
`$transaction`, `$queryRaw`, `$executeRaw`, their `Unsafe` forms, `$queryRawTyped`, `$connect`,
`$disconnect`, `$on` or `$extends` (ADR-0025). The type `MarketTransaction` exposes model
delegates only, proven with `tsc` in slice 1a; it throws `NoUnitOfWorkError` when none
is open and `MarketMismatchError` when `market` is not the unit's Market and tenant. Repositories
are typed against the exported `MarketTransaction` (`Prisma.TransactionClient` is assignable in
neither direction: verified with `tsc`). Module code has no other door to the database.

| Caller | How | Takes (foundations 5.2 rule 2) |
|---|---|---|
| A module's repository | `tx(market)` on every call; it never keeps the client | `MarketContext` |
| Outbox writer (5.2) | `tx(context.market)`; refuses a read-only unit | `CallContext` |
| Audit writer (own design, slice 6) | The same. Fixed here: it writes in the caller's unit and never opens one (ADR-0004 decision 7) | `CallContext` |
| `SubjectKeyService` store (foundations 4, row 8) | `createKey`, `destroyKey`: an open unit is required. `encrypt`, `decrypt`, `hmac`: the open unit when there is one, otherwise a read-only unit of their own | `MarketContext` |
| Relay, scheduler lock, `DatabaseProbe` | `PrismaRoot`, in short transactions of their own, never inside a unit | — |

### 3.4 Nesting with the access-rule mechanism
Outside to inside: entry adapter (builds the `CallContext`) → access-rule mechanism (minted
check, Market comparison, `AuthorisationCheck`; foundations 6.4) → use-case body →
`UnitOfWork.run`. The UnitOfWork is the inner one:

| # | Reason |
|---|---|
| 1 | Authorisation runs before the body (ADR-0018 decision 4); a denial opens no transaction and pins no connection |
| 2 | `Authenticator` and `AuthorisationCheck` read committed state (foundations 6.3 row 4) in a read-only unit of their own (3.1 row 9: no transaction, guard applied). Inside the caller's unit they would join its transaction, against ADR-0004 decision 5, and row 4 of 3.1 would throw |
| 3 | The ownership check of R6 is part of the body and runs inside the unit, on the rows the unit then changes |
| 4 | Slow work stays outside the transaction (row 5 of 3.1). Slice 1d hashes a password |

**Toss-up T1: who calls `run` (PA2; decided by Ali: option A).**

| Option | For | Against |
|---|---|---|
| A (decided; the identity design follows it). The use-case body calls `run` itself | Hashing and facade reads stay outside the transaction; visible in the code; a use case with no database work opens nothing | "At most one read-write `run` per use case" is a review rule. Softened: no database access exists outside a unit, and a nested `run` throws |
| B. The mechanism opens the unit from a static declaration | Cannot be forgotten | The whole body, hashing included, runs with a connection pinned; the mechanism of I2 grows |

## 4. `market_id` guard (I5)
### 4.1 Rule: equality with the unit's Market
ADR-0004 decision 3 asks for `market_id` in the `where`. Presence alone lets code that holds
another hosted Market's context read or write that Market inside this unit (the factory can mint
any hosted Market; foundations rule 5 of 8.2). The guard therefore requires **equality with the
Market the unit was opened for**, as the security-tester requires and Mojtaba recommends: stronger
than the ADR's wording and never weaker (PH1).

| Operation on a market-scoped model | Rule |
|---|---|
| `findUnique`, `findUniqueOrThrow`, `findFirst`, `findFirstOrThrow`, `findMany`, `count`, `aggregate`, `groupBy`, `update`, `updateMany`, `updateManyAndReturn`, `delete`, `deleteMany` | `where.marketId` is at the top level, as a plain value or `{ equals }` with no other key (`mode` included), and equals the unit's Market. Inside `OR` or `NOT`, or as `in` or `not`, it does not count, and neither does a compound selector alone: the top-level `marketId` is still required. A read by id also names the Market |
| Compound unique selectors (a `@@unique` or `@@id` of the model, named in `where`) | The guard refuses the call unless every compound unique selector of the model that contains `marketId` (and `tenantId`) names exactly the unit's Market (and tenant) as a plain value. Missing, `undefined`, `null`, `{ equals }`, a `FieldRef` or any other type is refused with `MarketGuardError`, also when the top-level `marketId` is right (spike 6: otherwise a contradictory pair surfaced as a confusing `P2002`). The selector key is Prisma's name (`name:`, or the fields joined by `_`), read from the map (9), never the `map:` database name |
| Top-level `where` keys | Allowed: a scalar field, a relation field, `AND`, `OR`, `NOT`, or a compound selector name the map lists for the model. Any other key is refused |
| `create`, `createMany`, `createManyAndReturn` | Every row's `marketId` and `tenantId` equal the unit's. The tenant too: no key or constraint would catch a wrong one (foundations 3.3) |
| `upsert` | Both rules: `where` (top-level `marketId` and the compound selector check above) and `create`. With the extra top-level field, Prisma still sends one native `INSERT … ON CONFLICT DO UPDATE … RETURNING` (spike 6); a database test of the first upsert (identity slice 2) pins this from Prisma's query events. An `upsert` whose `where` names the model's single-column `@id` field (`id`), alone or beside a compound selector, is refused: repositories upsert only by a compound `@@id` or `@@unique` that contains `marketId` (the throttle key `marketId_kind_keyHash` is one) (9) |
| `update`, `updateMany`, `updateManyAndReturn`, the `update` part of `upsert` | `data` sets neither `marketId` nor `tenantId`: a row never changes Market |
| Nested writes (a relation field in `data`) | Refused, `connect` and `connectOrCreate` included, in `create`, `update`, both branches of `upsert` and every row of `createMany`/`createManyAndReturn`. The guard finds relation fields through the map, which lists all of them (9). Verified: an unguarded client stores a nested `create` that carries the other Market. A repository writes each table with its own statement in the same unit |
| A scalar foreign key in `data` (`accountId: <id>`) | Not checked by the guard, which cannot know the parent's Market. The database refuses it: every in-module foreign key between scoped tables includes `market_id` (PM6, mandatory) |
| Nested reads (`include`, `select`, relation filters) | Allowed: relations never leave a module schema (ADR-0004 decision 3) and the rows hang from a parent already filtered by Market. Database backstop: PM6 (mandatory) |
| Any model operation with no open unit; any write in a read-only unit; a model the map does not know; an operation or client method the guard does not recognise, a new Prisma operation included (Hassan, finding 10) | Refused: the guard decides from an allow-list, and whatever it does not recognise is refused |
| `$queryRaw`, `$executeRaw`, their `Unsafe` forms and `$queryRawTyped` | Refused on the guarded client (4.2) |

### 4.2 Implementation, exemptions, raw SQL
| Topic | Decision |
|---|---|
| Mechanism | One Prisma client extension (`query.$allModels.$allOperations` plus the raw hooks, `$queryRawTyped` included; a test of slice 1a proves that each reaches the guard, on the interactive-transaction client and on the guarded base client that read-only units use), applied once where `PrismaService` builds its client. The decision is a pure function of (map entry, operation, arguments, open unit), unit-tested without a database; a refusal throws `MarketGuardError`, so the unit rolls back. Verified on Prisma 7.10 with the `pg` adapter: the hook runs for operations on the interactive-transaction client, with the model, the operation and the full arguments (nested data included); it sees the `AsyncLocalStorage` store; its query runs in the same transaction; interleaved units keep their own store; the cost is under 0.1 ms per query |
| Scoped models | From the generated model map (9): a scoped model has both `marketId` and `tenantId` |
| Exemption | A model without `market_id` says so in its schema file with a documentation line `/// @market-scope none: <reason>`. The generator fails on a model that has neither the columns nor the line, or both. An exemption is thus one visible line in a file Mojtaba signs off; Phase 2 has none unless the identity data design names one. An exempt model still needs an open unit |
| Raw SQL | The guard cannot read SQL, so inside a unit raw SQL is refused from slice 1a, for modules and platform alike. The platform's own raw statements (the relay's claim, the scheduler lock) run on `PrismaRoot` in transactions of their own and name the Market in the statement. The first repository that needs SQL Prisma cannot express, a row lock for example, brings a raw helper with it, approved by Mojtaba and Hassan: named statements on a checked-in list, the Market bound by the helper as the first parameter, each statement proven by a two-Market database test. Identity needs none in Phase 2: its "last holder" rules run `serializable` (PN5) **As built (inventory slice 2, part 2):** `named-statements.ts` holds the list (first entry `inventory.lock-stock-items`, `FOR NO KEY UPDATE`, ascending id, 1 to 1,000 distinct ids, Market and tenant bound from the open unit). Modules reach it only through `PrismaService.namedQuery`; a `<module>.<name>` statement may be called only from that module (`named-statement-owners.spec.ts`). The guard lets a raw operation through for the exact text of a listed statement, through `$queryRaw` or `$executeRaw`, with the open unit's Market and tenant as parameters, in an open read-write unit; it recognises the text because Prisma copies the `Sql` object before the extension sees it (measured). The option `lockTimeoutMs` (1 to 3000, read-write only; row 8) issues `SET LOCAL lock_timeout` as the first statement of each attempt. |

## 5. Outbox

**One outbox per module schema.** ADR-0006 decision 2 ("its own `<module>.outbox`") and ADR-0008
decision 2 (the outbox writer sits in the module's `infrastructure/`) decide it: there is no
single platform table. Every outbox has the same shape (PM1), so one platform writer and one relay
serve them all; the module's part is its table and one binding line.

### 5.1 Who stamps the envelope (foundations 3.6)
| Field | Stamped by | From |
|---|---|---|
| `type`, `aggregateType`, the shape of `payload` | The event definition (5.3) | Constants of the publishing module |
| `aggregateId`, `aggregateVersion`, `occurredAt`, the values of `payload` | The aggregate, when it records the event | Its own state. `occurredAt` is the instant the use case took from `Clock` and passed in: the one the row's own timestamps get |
| `eventId` | The outbox writer | `IdGenerator` |
| `market`, `correlationId` | The outbox writer | The `CallContext`, never the aggregate or the caller's data. A context whose Market is not the open unit's is refused |
| `causationId` | The outbox writer | `null`, or the consumed event's id handed over by an event-handling use case (6.4) |

The domain produces a `PendingEvent` (the first two rows); only the writer produces a
`DomainEvent`. Both are kernel types: `PendingEvent` is a helper of it (ADR-0020 decision 2).

### 5.2 Write path
```ts
interface OutboxWriter {
  append(context: CallContext, events: readonly PendingEvent[], causedBy?: Id): Promise<void>;
}
```
The use case calls it inside `work`, after the repository saved the aggregate. The writer is bound
per module (`OutboxWriterFactory.forModule(name)`: one line in the module's Nest module; a test
asserts that the name is the module's folder) and refuses: no open unit, or a read-only one; a
type that does not start with its module's name or is not in the event catalogue; a payload that
does not match its definition; a version outside 1 to 2^31−1. A refusal throws, so the unit rolls
back: an event is never dropped silently and never written without its state change (ADR-0006
decision 2). One row per event, inserted through the module's outbox model, so the guard checks
Market and tenant like any other row. Nothing else publishes: only the relay sees the bus (6.3).

### 5.3 No personal data in a payload (ADR-0009 decision 6, R5)
An event is declared with `defineEvent` (kernel) in the publishing module's `domain/` and
re-exported from its `contracts/` (ADR-0006 decision 6; `domain/` may import only the kernel,
ADR-0015 decision 4). A definition names the type, the version, the aggregate type and each
payload field with a kind from a closed vocabulary: `id`, `enumOf(values)`, `boolean`, `integer`,
`instant`, `permissionKey`, `listOf(kind)`, `optional(kind)`. No kind takes an arbitrary string.

| Layer | What it enforces |
|---|---|
| The vocabulary | A reason, a name, an email or a role name has no kind to be declared with. `enumOf` takes literal constants only (PH2). A new kind is a kernel change reviewed by the security-tester |
| The writer, at run time | Exactly the declared fields with the declared kinds; a `permissionKey` value must be known to the `PermissionRegistry` or its retired list (foundations 6.1) |
| `EventCatalogue` at boot (`platform/events/`) | Modules register their definitions, as with permissions: a duplicate type, or a first segment that is not the registering module, fails boot; sealed afterwards; the same in both roles |
| The contracts test | Builds the catalogue from the booted application and compares it with a checked-in snapshot of every type and its fields. A new type fails until the snapshot changes, so each one is seen in review (the pattern of C4). A changed field list of an existing version fails with "publish a new version" (ADR-0006 decision 6). This is how "no free-string payload field" is tested |
| Security review | Reads the snapshot diff. An `id` may still point at a person; that is allowed (identifiers only, brief section 6; PH2) |

## 6. Relay and event bus
### 6.1 Relay
A loop in the `worker` role (ADR-0006 decision 4). One pass visits every module outbox the model
map lists and, for each, every hosted Market (`MarketRegistry.hostedMarketIds()`; ADR-0003
decision 2), each in one short transaction on `PrismaRoot`:
```sql
SELECT <envelope columns> FROM "<module>".outbox
 WHERE market_id = $1 AND published_at IS NULL
 ORDER BY event_id LIMIT $2
   FOR UPDATE SKIP LOCKED;                          -- ADR-0006 decision 3
-- EventBus.publish(events, transaction)            -- 6.3
UPDATE "<module>".outbox SET published_at = $3 WHERE event_id = ANY($4);
```
`$3` is the `Clock` instant (foundations 3.2). A batch is 50 rows; a full batch is followed by the
next pass at once, an empty pass by a 500 ms pause (ADR-0006 targets under 1 s).

### 6.2 Delivery guarantees
| Topic | Guarantee |
|---|---|
| Loss | None: the row commits with the state change and stays unpublished until a transaction that published it commits |
| Crash between the use case's commit and the publish | The row is still unpublished; the next pass of any worker publishes it |
| Crash between publish and mark | In-process bus: both are in the relay's transaction and roll back together (ADR-0006 decision 4). A broker adapter publishes before the mark commits, so an event can be published twice |
| Delivery | At least once (ADR-0006 decision 3); consumers are idempotent (6.4) |
| Several workers | `SKIP LOCKED` gives concurrent relays disjoint rows (verified) |
| Selection | By `published_at IS NULL`, never by a cursor or a highest id: a transaction that commits late with an older id is still found |
| Order | **None is guaranteed** (ADR-0006 decision 3), per aggregate or per Market. A pass takes rows in `event_id` order, creation order to the millisecond (foundations 3.1): best effort only. Per aggregate, `aggregate_version` is unique and rises by one (10), so a consumer can drop a stale event and can see a gap |
| Market | Rows of a Market this stack does not host are never claimed; the worker looks for them at start and logs an error |
| Failure | A failed pass rolls back and is repeated; there is no per-row attempt count and no relay dead letter. The age of the oldest unpublished row per Market is logged when above 5 s (PK3) |
| Logs | Event id, type, Market, correlation id; never a payload |

### 6.3 `EventBus` port
`publish(events: readonly DomainEvent[], transaction: RelayTransaction): Promise<void>` is the
whole port: the swap point of ADR-0006 decision 8, in `platform/events/`. Only the relay calls it,
between claim and mark. The in-process adapter writes its delivery rows through `transaction`, an
opaque handle of `platform/persistence/`: that is what makes fan-out and mark one transaction. A
broker adapter ignores the handle and must tolerate a repeated `eventId`. Modules never see the
bus.

### 6.4 Consume side (built in slice 3: 6.5)
| Part | Specification |
|---|---|
| Subscription | Declared in the consuming module's `presentation/subscribers/`: a subscriber name `<module>.<handler>`, an event definition imported from the publisher's `contracts/`, a handler `(event, delivery, context)`. Registered at bootstrap, sealed, the same in both roles |
| Fan-out | `publish` inserts one `platform.event_delivery` row per event and subscriber (`pending`, no attempts, due now) with a copy of the envelope, so the dispatcher never reads a module schema. A repeated `(event_id, subscriber)` is ignored |
| Claim | Per hosted Market, the statement below in its own short transaction (shape verified). The claim counts the attempt and moves `next_attempt_at` forward by the back-off, so a handler that crashes needs no bookkeeping: the row comes due again |
| Entry adapter (foundations 5.1) | `MarketContextFactory.forMarket` on the envelope's Market, that Market's system actor, the envelope's correlation id, `createCallContext`. A Market not hosted here, another tenant or an unknown type is dead-lettered at once. The handler calls one use case whose access rule is `system` (foundations 6.2) |
| Idempotence (ADR-0006 decision 5) | The use case opens its unit with `UnitOfWork.runOnce(market, delivery, work)`: it inserts `(event_id, handler)` into the module's `inbox`, skips `work` when the row already exists, and marks the delivery `delivered`, all in the one transaction. A handler that returns without consuming its `delivery` has failed, unless it finished on purpose without an inbox row and opened no `runOnce`: a subscription declared `inbox: 'none'` (a re-read that converges, such as the search index) or a handler that calls `deliveredWithoutInbox(delivery)` for an event it skips. The dispatcher then marks it `delivered`, with no inbox row (BUG-015, 28 Nov 2026). External work (sending a mail) is done before `runOnce`, never inside it (3.1 row 5); a crash between the two repeats it, so such work is at least once |
| Back-off | `min(30 s × 2^(attempts − 1), 1 h)`, never less than the unit timeout |
| Dead letter | After 10 attempts (about three hours) the row becomes `dead` with an error code, never a message (12.3), and one error-level log line marked for alerting (ADR-0006 decision 4). Requeue is an operator routine, designed with the first consumer |
| Order | None: the handler compares `aggregate_version` with what its own read model stored |
```sql
UPDATE platform.event_delivery d
   SET attempts = d.attempts + 1, next_attempt_at = $2 + <back-off for d.attempts + 1>
 WHERE (d.event_id, d.subscriber) IN (
         SELECT event_id, subscriber FROM platform.event_delivery
          WHERE market_id = $1 AND status = 'pending' AND next_attempt_at <= $2
          ORDER BY next_attempt_at LIMIT $3 FOR UPDATE SKIP LOCKED)
RETURNING d.*;
```

**6.4 as built in identity slice 3 (Hossein, 2026-10-08): confirmed, with these details.**
The fan-out is a raw `INSERT … ON CONFLICT DO NOTHING` through the relay's transaction
(`platform/persistence/outbox/in-process-event-bus.ts`). The claim also filters on the Market's
tenant, as the relay does, and caps the back-off exponent. The worker runs the dispatcher in a
second loop beside the relay, with the same idle pause, and stop ends both loops. Delivery is
dead at once for an unknown subscriber, a type that is not the subscription's, an envelope
that does not parse and a payload that does not decode against the subscription's definition.
It is retried for a handler that throws or one that returns without a committed `runOnce`, except one that said it needs no inbox (`inbox: 'none'`, `deliveredWithoutInbox`) and opened no `runOnce` (BUG-015). The
delivery a handler receives is a frozen handle: `runOnce` refuses a copy, one from another
Market and a work result that is an error, which rolls back. A claimed row goes to its handler
only while the lease end the claim stored (`next_attempt_at`, returned by the claim) is at least
a 20 s handler budget away: a read unit (5 s + 2 s connection wait), the mail call (5 s) and the
`runOnce` unit (5 s + 2 s). The rest of the batch is given back as due now, without spending an
attempt, and only while the row still holds this claim: the give-back matches both the attempts
and the lease end the claim returned, so a later claim of the row, even one given back again,
is never undone (Mojtaba F1, C1, C2). Still to come: the requeue
routine, and pruning of `delivered` rows (the application has no DELETE on
`platform.event_delivery`; Mojtaba to size it before production).

### 6.5 What Phase 2 builds
| Part | Slice 1b | Later |
|---|---|---|
| `DomainEvent`, `PendingEvent`, `defineEvent`, `EventCatalogue`, the contracts test | Built | — |
| `OutboxWriter`, `identity.outbox` | Built | — |
| Relay, `EventBus` port, in-process adapter | Built. With no subscription the adapter has nothing to write; tests use a recording bus | — |
| `platform.event_delivery`, subscriptions, fan-out, dispatcher, back-off, dead letter, `<module>.inbox`, `runOnce`, the event entry adapter | Specified (6.4, PM3, PM4) | Slice 3, in the same change as the first subscription: identity's mail handlers subscribe to identity's own events (identity design, section 9). That slice confirms or corrects 6.4 |
| Outbox pruning | None: rows are kept; they hold identifiers only | With the first subscriber that needs history (a replay from the kept rows), or at one million rows |

Identity consumes no other module's event in Phase 2 (brief section 6), but subscribes to its
own to send mail. Splitting slice 1b (publish path) from slice 3 (delivery side) is a reading of
ADR-0015 decision 3 and ADR-0006 decision 4: **PA1**, accepted by Ali with inline notes in
ADR-0023; no deployed environment exists before slice 3. Earlier events are not delivered later.

## 7. Scheduler
```ts
interface JobDefinition {
  readonly name: string; // '<module>.<job>'
  readonly every: Temporal.Duration; // a fixed interval; no cron, no wall-clock time
  readonly maxRunMs?: number; // default 60000, at most 600000
  readonly runAtStart?: boolean; // first tick at worker start (identity slice 5)
  run(context: CallContext): Promise<void>; // calls one use case whose access rule is `system`
}
```
| Topic | Decision |
|---|---|
| Where definitions live | In the owning module's `presentation/jobs/`: a job is an entry point like a controller, so foundations rule 9 of 8.2 covers it unchanged (PA6). Modules register with `JobRegistry` (`platform/scheduler/`) at bootstrap: the first segment is the module, a duplicate fails boot, sealed. A platform job sits beside the platform code it serves |
| Who runs | The `worker` role only (ADR-0006 decision 7). Each worker ticks every `every`, first after a random part of the interval |
| `runAtStart` (as built, identity slice 5) | An optional `runAtStart: true` on a `JobDefinition` makes its first tick run at worker start instead of after a random part of the interval; later ticks follow `every`. A run of such a job that fails for a Market, or whose lock transaction does not start, runs again after 15 s, then after twice that and so on while the wait stays below `every` (`FIRST_RETRY_MS`; kept in memory only). For jobs the application needs before it can serve a flow, such as `identity.seed-roles`. The lock and the "safe to run twice" rule are unchanged |
| Runs in flight (as built, relay starvation fix, 2026-11-11) | Each run holds a pooled connection for its lock for the whole run and more for its work, so the jobs due together (nine `runAtStart` jobs at start, then the 5 s and 10 s jobs) held the pool and the relay and the dispatcher failed their 2 s connection wait pass after pass. One worker now runs at most a third of its pool (`DATABASE_POOL_MAX`) of ticked runs at once, at least two, in two lanes: one run for jobs whose `maxRunMs` is above 2 minutes (the imports, the 5-minute reindexes, rebuilds and reconciles; `LONG_JOB_MAX_RUN_MS`) and the rest for the other jobs (default 10: 2 + 1, at most 6 connections), so a long run never holds back the 5 s and 10 s jobs. A tick that finds its lane full waits in that lane's queue, once per job; a tick of a job whose run is still in flight is dropped; stopping drops the queues. `runJobOnce` (tests) is not bounded. Below 6 connections the jobs can still take the whole pool. Possible later step (Mojtaba): hold the advisory locks on a dedicated connection outside the pool |
| Per Market | A run iterates `MarketRegistry.hostedMarketIds()`. For each: `MarketContextFactory.forMarket`, the system actor, a newly generated correlation id, `createCallContext`, then `run(context)`. A failure is logged with job, Market and correlation id, and the next Market still runs (foundations 5.1) |
| Overlap across processes | One runner per job (ADR-0006 decision 7): the runner holds `pg_try_advisory_xact_lock(key)` in a transaction of its own on `PrismaRoot` for the whole run, and skips the tick when the lock is taken. The transaction-scoped form, because Prisma's pool gives no session affinity outside a transaction: a session lock taken through the pool was "released" on another connection and stayed held (verified). **PA3** |
| Lock key | The first 8 bytes of SHA-256 over `mondapac.job:<name>`, as a signed 64-bit integer (`node:crypto`) |
| Limits | The lock transaction ends at `maxRunMs`, and a lost connection ends it too. The lock saves cost and noise; it is not a correctness control: **every job is safe to run twice and concurrently** |
| Schedule state | None is stored: with N workers a job runs at most N times per interval, never two at once. No table |
| Zone-aware work | A "daily" rule is a frequent job whose use case finds the parties whose local boundary has passed (ADR-0005 decision 6). The runner knows no time zone |
| Batches | Bounded batches, one unit of work per batch (3.1 row 8), until nothing is left or the time is spent |
| Phase 2 | The runner lands in slice 1b (ADR-0015 decision 3). Validity never depends on a job: expiry is decided at read time against `Clock` (brief section 6), and a job only deletes what is already invalid: expired sessions, expired or used one-time links, expired invitations. Identity's jobs (its 12.2): `identity.purge-expired`, hourly, slice 2; `identity.purge-unverified-accounts`, daily, slice 3. No platform job in Phase 2 |
| Later | Pruning of delivered and inbox rows (before the first deployed environment); the audit sealer (own design, slice 6); CERT-14/15, SUB-06, HLT-03 at their modules' gates |

## 8. `APP_ROLE`
| Topic | Decision |
|---|---|
| Variable | Not in the code today: `AppConfig` has no role and `main.ts` always listens. `APP_ROLE`: `api` or `worker` (ADR-0006 decision 4, ADR-0008 decision 1). Required, validated by `loadAppConfig`, no default: a worker that silently started as `api` would relay nothing and nothing would fail (PA7) |
| `api` runs | The HTTP server: guards, controllers, docs. It writes outbox rows; it never relays, dispatches or schedules |
| `worker` runs | The relay and the scheduler; from slice 3 the dispatcher, later the audit sealer. No HTTP listener, so no API surface |
| Shared | **One module graph.** Both roles build the same `AppModule.register()`: every module, the guard array, both authorisation ports (foundations 6.3 row 1), and so the same sealed `PermissionRegistry` (foundations 6.1 row 2), `EventCatalogue` and `JobRegistry`. A use case behaves the same in both. One `DATABASE_URL` and one database role in Phase 2; before the first deployed environment, separate api and worker roles, and only the worker may `UPDATE` `published_at` and the delivery columns (PH4) |
| Composition root | `main.ts` branches once. `api`: `NestFactory.create`, `configureApp`, `listen`. `worker`: `NestFactory.createApplicationContext`, shutdown hooks, `WorkerRuntime.start()`. Verified: the application context boots the full graph, runs the lifecycle hooks and has no HTTP server; controllers are constructed but nothing routes to them |
| Who reads the role | `main.ts` and `platform/worker/` only (rule 3 of 12.2). A module never branches on it |
| Starting and stopping | `main.ts` calls `WorkerRuntime.start()`; no lifecycle hook starts a loop, so building the graph in a test starts no timer. `stop()` runs on shutdown: no new pass, up to 10 s for the pass in flight. A signal while the role still starts exits 0 too: `stop-signals.ts` listens before the module graph is loaded (30 Dec 2026). Safety never depends on a clean stop (6.2) |
| Tests | A test builds the graph with `testAppConfig({ APP_ROLE: 'worker' })` and drives `relay.runOnce()` and `scheduler.runJobOnce(name)` itself. One test per role boots through the real bootstrap function; the CI boot probe also starts a worker and stops it with SIGTERM (PK2) |
| Liveness | In Phase 2 a heartbeat log line per minute. A probe for the worker is decided before the first deployed environment (PK2) |

## 9. "Model to owning module" rule (I14)

| Topic | Decision |
|---|---|
| The map | A generator reads `prisma/schema/*.prisma` (the parser `scripts/check-prisma-boundaries.mjs` already has, moved to a shared file) and writes `apps/api/src/generated/model-map.ts` on `pnpm db:generate`, beside the generated client and git-ignored like it. Per model: owning module (the file name, as today), schema, table, client property name, `scoped` or `exempt` (4.2), every relation field (a generator test compares them with the schema), compound unique selectors (Prisma name and fields, 4.1), and the in-module foreign keys between scoped models (PM6). Per module: its outbox model and, later, its inbox model. Three readers: the guard, the outbox writer and relay, and the check below |
| The rule (ADR-0004 decision 3, ADR-0008 decision 6) | In `apps/api/src/modules/<m>/` and `apps/api/src/platform/`, every reference to a Prisma model names a model owned by the file's own module; `platform/` owns `platform.prisma`. A reference is a property of that name read from a client or transaction value, a `Prisma.<Model>…` type, or an import from the generated `models/` folder. The check parses files with the TypeScript compiler API (installed; no type information needed) and looks only at files that may import Prisma at all: `infrastructure/` and `platform/persistence/` (the existing dependency-cruiser rules keep it out of the rest) |
| The named exception | Files under `platform/persistence/outbox/` may reference the models mapped to the table `outbox` or `inbox` of any module schema, through the map, and nothing else of a module. The reverse holds too: those models are reserved for that folder, so even the owning module writes its outbox only through `OutboxWriter`. Two table names and one path, written in the script |
| Where it runs | In `scripts/check-prisma-boundaries.mjs`, under `pnpm boundaries` and so under `pnpm verify` and CI (ADR-0014 decision 7), with fixtures in `apps/api/test/boundary-fixtures/` asserted by `boundaries.spec.ts`. Not an ESLint rule: the map is generated data and this script already owns the Prisma checks. It also gains the schema-side checks: every model is scoped or declared exempt; `market_id` and `tenant_id` come together; every outbox model has the same fields; every `@unique`, `@@unique` and `@@id` of a scoped model contains `marketId`, except the single-column UUID `@id`, and the ADR-0006 keys of the models mapped to `inbox` and `event_delivery`, which lead with the UUIDv7 `event_id` (named in the script, like the outbox exception); every `@relation` between two scoped models has `marketId` in both `fields` and `references`, at the same position in both lists (PM6). Fixtures include a `@relation` that pairs `marketId` with another column, a `name:`-named selector and `@@unique([kind, marketId])` |

## 10. Aggregate version (I7)

| Topic | Convention |
|---|---|
| Column | Every aggregate root table has `version`: a 32-bit integer, NOT NULL, no default; the insert writes 1 (foundations 3.6) |
| Domain | The aggregate carries `version`. Each state-changing operation raises it by exactly one and records at most one event, whose `aggregateVersion` is the new value: no two events of one aggregate share a version. A change to a child row goes through the root and raises it too |
| Save | One statement: update where `id`, `marketId` and `version` equal the loaded values, writing the new version. Zero rows changed is a stale write (verified: `updateMany` reports 0; `update` throws `P2025`) |
| How it surfaces | The repository throws `StaleAggregateError` (aggregate type and id, nothing else) and the unit rolls back (3.1 row 3). No automatic retry: the decision was made on state that is no longer current |
| At the edge | HTTP: one platform filter answers 409 with a code: `conflict.stale` for `StaleAggregateError`, `conflict.retry` for `TransactionConflictError` (`40001` or `40P01` after four attempts, or `55P03` at once); the codes belong to I12 (PN7). A statement timeout (`57014`) is not a conflict: 500, logged at error level with the reduced error (12.3), since it points at a slow query and a client retry would repeat the load. Job: logged; the next run picks the work up. Event delivery: retried by back-off |
| Creation races | Two inserts for one natural key are decided by a unique constraint; the repository maps the constraint name (Prisma `P2002`) to its own `Result` error. Never read-then-insert |

## 11. Inputs for Mojtaba (query side only; the tables are his)

| # | Object | What the queries need |
|---|---|---|
| PM1 | `<module>.outbox`, one per module, identical | The eleven envelope fields of ADR-0006 decision 1 (`event_id` as the key, `payload` as `jsonb`, `causation_id` nullable) plus a nullable `published_at`. Queries: insert in the caller's transaction; claim (6.1); mark by `event_id = ANY`; oldest unpublished per Market. Index: partial, `(market_id, event_id) WHERE published_at IS NULL` (verified on PostgreSQL 16, 200,000 rows of which 1,000 unpublished: index scan, no sort, 0.09 ms). Unique `(market_id, aggregate_id, aggregate_version)` (I7), led by `market_id` like every index (ADR-0004 decision 4; data design 3.1); an aggregate lives in one Market, so the guarantee is the same. No attempt, owner or error column. Not pruned in Phase 2 |
| PM2 | Grants on an outbox | Application role: `INSERT`, `SELECT` and `UPDATE (published_at)` only. Verified with a scratch role: the claim with `FOR UPDATE` and the mark work under the column-level grant; updating `payload` and deleting fail with `42501` |
| PM3 | `platform.event_delivery` (slice 3) | The columns of ADR-0006 decision 4 plus `market_id`, `tenant_id`, the envelope copy, an error code, and the timestamps pruning needs. Key `(event_id, subscriber)`. Queries: fan-out insert ignoring conflicts; claim (6.4); mark by key; list dead rows per Market; delete delivered rows past a retention. Index: partial, `(market_id, next_attempt_at) WHERE status = 'pending'` (verified with 100,000 rows: index scan, 0.8 ms for a claim of 20). Dead letters are rows of this table |
| PM4 | `<module>.inbox` (slice 3: `identity.inbox`) | Key `(event_id, handler)` (ADR-0006 decision 5), `market_id`, `tenant_id`, `processed_at`. Queries: insert ignoring a conflict and reporting whether a row was inserted; delete rows older than a horizon longer than the redelivery window (three hours) plus the retention of delivered rows |
| PM5 | Aggregate root tables | `version integer NOT NULL`, no default, CHECK `>= 1` (10) |
| PM6 | Child tables of a market-scoped parent | Mandatory for every in-module foreign key between scoped tables (Hassan, spike 6 review): the key includes `market_id` (`(market_id, parent_id)` to the parent's unique `(market_id, id)`), so a child cannot belong to another Market than its parent. It is the only control on a scalar foreign key in `data`, which the guard cannot check (4.1), and keeps nested reads safe. Checked on the schema (9) and by one two-Market `test:db` case per such key, driven by the map (13) |
| PM7 | Prisma models | One outbox model per module (`@@map("outbox")`), so migrations and the drift check stay Prisma's. Recommended: model names start with the module's name (`IdentityOutbox`), since model names are global. Exemptions: the line of 4.2 |
| PM8 | Scheduler | No table. Advisory lock keys are 64-bit hashes of `mondapac.job:<name>`. Measured (data design 10): Prisma Migrate holds the session advisory lock with key `72707369`; the keys of identity's two jobs are `6283714585531761361` and `5423381668565611002`, so there is no clash, and a unit test asserts that no job key equals Prisma's |

## 12. Placement and boundaries
### 12.1 Layout (slices 1a and 1b)
```
packages/shared-kernel/src/domain-event.ts   DomainEvent, PendingEvent, defineEvent, field kinds
apps/api/src/platform/
  unit-of-work/   UnitOfWork port and token; the error classes of 3, 4 and 10 (no Prisma)
  events/         OutboxWriter and EventBus ports, EventCatalogue
  scheduler/      JobDefinition, JobRegistry, runner, lock key
  worker/         WorkerRuntime: starts and stops the relay and the scheduler
  persistence/    PrismaRoot, PrismaService, the guard, the UnitOfWork implementation,
                  outbox/ (writer, relay, in-process bus; slice 3: dispatcher and inbox writer)
apps/api/src/modules/<m>/domain/events/      event definitions, re-exported by contracts/
apps/api/src/modules/<m>/presentation/jobs/  job definitions; presentation/subscribers/ (slice 3)
scripts/          the model-map generator and the checks of 9
```
The ports sit outside `platform/persistence/` so that `application/` can import them and the rule
`persistence-internals-are-private` stays unchanged (the pattern of foundations 4, row 13).

### 12.2 Boundary rules (foundations rule 9 of 8.2 also covers `presentation/jobs/`, unchanged)
| # | Rule | Tool | What it forbids |
|---|---|---|---|
| 1 | Model ownership (9) | `check-prisma-boundaries.mjs` | A reference to another module's model; any reference to an outbox or inbox model outside `platform/persistence/outbox/` |
| 2 | `persistence-root-is-private` (new) | dependency-cruiser, plus the test on `PersistenceModule` exports (foundations 7, item 4) | `modules/*/infrastructure/` importing anything of `platform/persistence/` but `prisma.service.ts` |
| 3 | `app-role-is-read-in-two-places` (new) | ESLint | `appRole` read outside `main.ts` and `platform/worker/` |
| 4 | `no-raw-sql-or-transaction-in-modules` (new) | ESLint | `$queryRaw`, `$executeRaw`, their `Unsafe` forms, `$queryRawTyped` and `$transaction` under `src/modules/`. The guard is the run-time control; the lint only fails earlier |

### 12.3 Database errors never reach a log or a response whole
Verified: a CHECK violation (`P2039`) carries the whole failing row in
`meta.driverAdapterError.cause.detail`, and a malformed id (`P2007`) puts the input value in the
message; pino's error serializer copies both. One function in `platform/persistence/` reduces any
Prisma or driver error to its name, Prisma code, SQLSTATE and constraint name, and the logger uses
it for every error it serialises; field names may stay. `message`, `meta` (with `meta.cause` and
`detail`) and query parameters of a database error are never logged, stored in a dead letter or
returned. This answers the open check of I15 (PH3, decided by Hassan).

## 13. Testing

Database tests: `pnpm test:db`, as the application role, for AU and ZZ (ADR-0003 decision 9).

| What | Kind | Notes |
|---|---|---|
| The guard's decision function over a table of cases: every row of 4.1, and: a compound selector alone refused; the other Market in the selector beside the unit's Market at the top level refused with `MarketGuardError` (not `P2002`); the unit's Market in both allowed; selector `marketId` missing, `undefined`, `null`, `{ equals }` or another object, or another `tenantId`, refused; a `name:`-named selector and a selector whose `marketId` is not the leading field; an unknown top-level `where` key refused; `{ equals, mode: 'insensitive' }` refused; `connect` and `connectOrCreate` in `create`, `update`, both `upsert` branches and `createMany` refused; `upsert` by `id` refused, alone and beside a valid compound selector; `upsert` by the compound `@@id` `marketId_kind_keyHash` with the top-level `marketId` allowed. `defineEvent` and payload validation; the lock key; the back-off. The conflict classifier: both shapes with `40001` and with `40P01` (retry); `55P03` as `P2039` (conflict, no retry); `P2034` with no code, `P2002`, `P2028`, `08006` at commit and `57014` (none a conflict); `40001` in a nested cause off the two documented paths (not retried) | Unit | No database, no Nest |
| **A query without the Market fails.** For every scoped model in the generated map: no `where`; a `where` without `marketId`; the other fixture's Market; `create` with the other Market or another tenant; a nested write; a query with no open unit; raw SQL. For every in-module foreign key between scoped models in the map (PM6): in an AU unit, a `create`, and an `update` where section 7 of the module's data design grants `UPDATE` on the foreign-key column (the expected map of data platform.md 10.5 says which), whose scalar foreign key names the ZZ fixture's parent id are refused by the database (`23503`, `P2003`) and write no row, and the same the other way round | Database | Driven by the map, so a new model is covered without a new test. Until identity's tables exist it runs on `AuditLog`; `AuditLog` has no in-module foreign key, so until then the PM6 case runs on a test-only pair of scoped parent and child tables with a composite key, created by the test setup as the migrator and dropped after. Every refusal is checked by its error class and "no row written" by a read through `PrismaRoot` |
| UnitOfWork: `ok` commits; `err` and a thrown error commit nothing; nested `run` throws `NestedUnitOfWorkError`; two serialisable units in conflict both succeed after one retry; `40001` on every attempt ends after exactly 4 attempts, commits nothing and answers 409 `conflict.retry`, once raised at a statement and once at `COMMIT` through a test-only `DEFERRABLE INITIALLY DEFERRED` constraint trigger raising `40001` (created by the test setup as the migrator, dropped after); a lock held past `lock_timeout` gives `TransactionConflictError` after one attempt and 409 `conflict.retry`; the timeout; pool exhaustion fails within 2 s; a unit for AU cannot be used with ZZ's context. Read-only unit (ADR-0025): opens no transaction, proven twice: Prisma's query events show no `BEGIN` or `SET TRANSACTION` for the unit, and, while the test holds `LOCK TABLE … IN ACCESS EXCLUSIVE MODE` on the read table in a migrator transaction, the unit's blocked statement (found in `pg_stat_activity` by `wait_event_type` `Lock` on that table, read from a separate connection) has `xact_start` equal to its `query_start`, so it runs in its own implicit transaction; after the lock is released, no backend of the pool is `idle in transaction`; refuses every write, raw SQL and `$transaction`; every `$`-method of the client it hands out is absent or refused; a query started inside and awaited after `run` returns is refused; a read for the other fixture's Market is refused; `readOnly` with `isolation` or `timeoutMs` refused; a read-only unit inside a unit and a unit inside a read-only unit both throw `NestedUnitOfWorkError`; pool exhaustion fails within 2 s for a read-only unit too; the outbox writer and the platform writers refuse to run in a read-only unit. The `tsc` proof of ADR-0025 condition (b) is a type test (`// @ts-expect-error` on each `$`-method of `MarketTransaction`) under `pnpm typecheck`. Role settings, as the login role outside a transaction: `statement_timeout` 30s, `lock_timeout` 3s, `idle_in_transaction_session_timeout` 1min, `plan_cache_mode` auto; `current_setting('transaction_isolation')` is `read committed` inside a default unit, read through a test-only probe on `PrismaRoot` with the same pool and role, because raw SQL is refused inside a unit; no entry for `default_transaction_isolation` or `default_transaction_read_only` in `pg_db_role_setting` for the login roles or the database, and `default_transaction_read_only` is `off` (the role test of data platform.md 10.4). `DatabaseProbe` refuses to start, with a logged reason, when `default_transaction_isolation` is anything but `read committed` for the login role (the setup sets it with `ALTER DATABASE` on the throwaway test database and resets it after) | Database, boot | Replaces the direct `prisma.auditLog` calls in `apps/api/test/db/platform.db-spec.ts` |
| Isolation of the writers of 3.1 row 6 (Hassan, finding 8): each identity use case that writes `role_assignments`, `seller_memberships.state` or `accounts.status` opens its unit `serializable` | Unit, one assertion per use case | With each writer's slice; Hassan checks it at 8a and 11 |
| Outbox: an `err` unit leaves no row; stamping (5.1); an undeclared field, another module's type and a ZZ context in an AU unit are refused | Database | Both fixtures |
| Relay: each row reaches a recording bus and is marked once; two relays at once never publish one row twice; rows of AU and ZZ go out with their own Market | Database | `relay.runOnce()` |
| **Crash between commit and publish.** A unit commits a state change and its outbox row. Relay A claims the row and its bus throws (and, in a second case, its transaction is aborted after publish): the row is still unpublished. Relay B publishes it. Assert: the row is marked once; the recording bus saw the event at least once and, in the second case, twice with the same `eventId` | Database | Proves "no loss" and documents "at least once" |
| Scheduler: two runners and one lock run the job once; a job that fails for AU still runs for ZZ; each run gets the system actor of its Market and its own correlation id | Database | `scheduler.runJobOnce(name)` |
| Version: two saves from one loaded version give one `StaleAggregateError`; HTTP answers 409 | Database, HTTP | With identity's first aggregate |
| Catalog: every `outbox` table has the same columns; a table with `market_id` has `tenant_id`. The event catalogue snapshot (5.3) | Database; contracts test | Extends the catalog test of foundations 9; one checked-in file |
| Schema checks of 9, as `boundaries.spec.ts` fixtures, each a failing schema the script must reject and one that passes: a model with neither or both scope markers; `market_id` without `tenant_id`; an outbox model whose fields differ; a `@unique`, `@@unique` or `@@id` of a scoped model without `marketId` (the single-column UUID `@id` and the named `inbox` and `event_delivery` keys pass); a `@relation` between scoped models without `marketId` in `fields` or `references`, and one with `marketId` at different positions in the two lists (PM6); a `name:`-named selector and `@@unique([kind, marketId])` mapped under Prisma's names | Fixtures | Under `pnpm boundaries` |
| Native upsert (4.1): the first upsert of identity slice 2 is sent as one `INSERT … ON CONFLICT … DO UPDATE … RETURNING`, asserted from Prisma's query events | Database | With identity slice 2 |
| Roles: `api` and `worker` boot; a missing or unknown `APP_ROLE` fails boot; the worker opens no port; the registries are equal in both. One fixture per rule of 12.2; the error reducer of 12.3 with a failing-row value that must not appear | Unit, boot, fixtures | — |

## 14. Dependencies and evidence

**No new dependency.** Prisma 7 (client extensions, interactive transactions), `pg` through the
adapter, Node's standard library (`node:async_hooks`, `node:crypto`), the TypeScript compiler API
in a script (already installed) and PostgreSQL cover everything here; nothing is requested for the
bundled list of ADR-0018 decision 8.

My checks ran in a scratch copy on Node 24.21.0 (the guard run also on 24.9.0, then the ADR-0014
minimum, with `engine-strict` off; ADR-0021 raises the minimum Node version to 24.15) with
Prisma 7.10.0, `@prisma/adapter-pg` 7.10.0, `pg` 8.23.1, NestJS 12 and PostgreSQL 16.15, on a
throwaway database that was dropped afterwards.

| Verified | Used in |
|---|---|
| A client with `$extends` is not an `instanceof PrismaClient`; its transaction client has no `$extends`; `Prisma.TransactionClient` and the extended transaction client are assignable in neither direction (`tsc`, TypeScript 6.0.3) | 3.3 |
| A query extension runs for operations inside an interactive transaction, in that transaction, with the full arguments and with the `AsyncLocalStorage` store visible; interleaved transactions keep their own store. A query returned un-awaited from the transaction callback runs outside the store's scope | 3.2, 4.2 |
| A prototype guard refused all 20 bad cases of 4.1 and accepted the good ones, with no row written for the other Market; `findUnique` accepts `marketId` beside the id | 4 |
| Throwing rolls back; a sentinel carries an `err` result out; every statement of one transaction ran on one backend process. `SET TRANSACTION READ ONLY` works as the first statement (not used: PA5) | 3.1 |
| The transaction timeout does not interrupt a running statement: `P2028` came after the 1.5 s statement finished, and nothing was committed. A callback that returns after the timeout gets `P2028` at commit | 3.1 row 8 |
| A serialisation failure at commit is a bare `DriverAdapterError` (`meta` null, `cause.originalCode` `40001`, `cause.kind` `TransactionWriteConflict`), not a Prisma known-request error. A serialisation failure or a deadlock at a statement is `P2034` with `40001` or `40P01` in `meta.driverAdapterError.cause.originalCode`. Spike 6 confirmed both codes at a statement and 5 of 5 failures at commit; these are the classifier's only two paths. A lock timeout arrives as `P2039` and a statement timeout as `P2010`, each with its SQLSTATE (`55P03`, `57014`) on the first path, `meta.driverAdapterError.cause.originalCode` | 3.1 row 7 |
| At run time the transaction client still has `$transaction`, and calling it joins the outer transaction silently. A second transaction with a pool of one fails with `P2028` after the wait limit | 3.1 row 4, rule 4 of 12.2 |
| A session advisory lock through the pool was taken on one connection, "released" on another (`false`) and stayed held. A transaction-scoped lock held in an interactive transaction excludes a second taker and frees on commit; the idle holder has no `backend_xmin`, so it does not hold back vacuum. A role-level `idle_in_transaction_session_timeout` kills that holder unless the lock transaction sets it to 0 with `SET LOCAL` | 7, PK1 |
| `FOR UPDATE SKIP LOCKED`: two concurrent claims were disjoint; a claim that fails before commit leaves its rows unpublished; both claim statements use their partial index | 6, 11 |
| An application context of the full `AppModule` boots, runs lifecycle hooks and has no HTTP server. Where database errors carry row values | 8, 12.3 |

**Not verified:** PostgreSQL 17 (compose and CI run 17; nothing above is specific to 16); the
real application role of foundations slice 0 item 7, which does not exist yet; the rules of 12.2
against fixtures; the map generator, the ownership check and `defineEvent` (not prototyped).

## 15. Trade-offs and what to revisit

| Choice | Cost accepted | Revisit when |
|---|---|---|
| No nesting of units | A use case cannot read another module's facade in the middle of its transaction | A real use case needs it: then a designed independent unit with a pool budget |
| The use case opens its own unit (T1) | "At most one read-write `run`" is a review rule | The access-rule mechanism can count runs cheaply |
| The guard refuses nested writes and raw SQL | Repositories write table by table; no row lock until the raw helper exists | The first repository that needs raw SQL (4.2) |
| The guard lives in the client, not in the database | A raw statement written later can still forget the Market; review and the two-Market test catch it | Hassan asks for a database control: row-level security with a per-transaction setting, as its own design with Mojtaba; then read-only units return to a transaction or carry the setting per statement, and session-level settings on pooled connections stay forbidden (ADR-0025) |
| Read-only units open no transaction (ADR-0025) | No snapshot across the statements of a read-only unit; no unit timeout, only 30 s per statement | A read needs one snapshot (a new option, own design), or the gate needs a deadline of its own |
| READ COMMITTED by default | An invariant across rows needs a constraint or an explicit `serializable` | A defect is traced to it |
| One outbox per module, polled per Market | Idle polling is modules × Markets small queries every 500 ms | Many modules publish: wake the relay with `LISTEN`/`NOTIFY`, same tables |
| No ordering guarantee | Every consumer handles stale and missing versions | A consumer needs strict order per aggregate: a new ADR |
| The consume side lands in slice 3, not slice 1b (PA1) | 6.4 may change when slice 3 is built; an event published before a subscriber exists is not delivered to it | Slice 3 |
| Stateless scheduler; the lock is not a correctness control | A job may run once per worker per interval and must tolerate overlap | A job must run exactly once per period (payouts, Phase 5): a schedule-state table |
| Closed payload vocabulary | A new kind of field is a kernel change | `Money` in an event, with `Money`'s own trigger |
| `SubjectKeyService` works inside the unit (foundations 4, row 8) | With a deployed key service, unwrapping a key is a network call inside a transaction, the one exception to row 5 of 3.1 | The deployed `KeyWrapper` adapter is designed |

## 16. Open points

### (a) Decided by Ali (cto), 2026-10-03
Every inline note on an ADR named below is in ADR-0023 "Platform amendments from identity G2",
which Ali writes in parallel and which is accepted with the G2 approval.

| # | Question | Decided by Ali 2026-10-03 |
|---|---|---|
| PA1 | Is ADR-0015 decision 3 (row "UnitOfWork, outbox relay, event bus, scheduler, `APP_ROLE`"), with ADR-0006 decision 4, met when the bus port, the in-process adapter and the publish path land in slice 1b, and delivery to subscribers (6.4) in slice 3 with identity's mail handlers, the first subscription? | Accept. Inline notes on ADR-0015 decision 3 and ADR-0006 decision 4. No deployed environment exists before slice 3. `event_delivery` and `identity.inbox` are in Mojtaba's design now |
| PA2 | T1 (3.4): who calls `UnitOfWork.run` | Option A: the use-case body |
| PA3 | ADR-0006 decision 7 names `pg_try_advisory_lock`; the design uses `pg_try_advisory_xact_lock` inside a transaction (7) | Accept, as a reading of decision 7 (note in ADR-0023) |
| PA4 | The `AsyncLocalStorage` store also holds the `MarketContext` the unit was opened with (3.2): inside foundations 5.2? | Accept: only `platform/persistence` reads the stored Market |
| PA5 | ADR-0004 decision 5: read-only work opens a transaction; a scope without one would save two round trips per read | Keep the transaction; decision 5 is unchanged. Revisit with spike 6 (identity design 12.3). Revisited 2026-10-07 (Ali, CTO): read-only units open no transaction, option A; ADR-0025 (accepted on Hassan's review of 2026-10-07) |
| PA6 | Job and subscriber definitions live in `presentation/` (ADR-0008 decision 2 lists controllers there) | Accept, with a note on ADR-0008 decision 2 |
| PA7 | `APP_ROLE` is required with no default (8); it changes shared files | Required, no default. The shared files (`.env.example`, the CI boot probe, the Commands text of `CLAUDE.md`, the root `package.json`) go in a PR of their own, announced on the board first |
| PA8 | Slice 1 as four PRs: 1a UnitOfWork, guard, model map and ownership check, tested on `AuditLog`; 1b events, outbox writer, `identity.outbox` (data design M9), relay, bus port, scheduler, `APP_ROLE`; 1c `SubjectKeyService`, `ActorContext` and `CallContext`, the access-rule mechanism with its CI check (identity design 5.2, 12.1); 1d identity's registration | Accept, as identity 14.1 item 7: one branch and one PR each (rule 13 of `CLAUDE.md`); ADR-0015's "in the same change as" reads "no later than, never after" (note on decision 3). Bagher checks the ADR-0015 triggers on slice 1d |
| Added | Ali's own addition | ADR-0023 also notes ADR-0004 decision 5: a use case opens at most one read-write unit; read-only units may come before it, and the gate reads in its own unit. Hassan's finding 1 adds the reservation unit of 3.1 row 5, which that note must name too |

### (b) Questions for Hassan (security-tester)
| # | Question | Answer |
|---|---|---|
| PH1 | Is the rule set of 4.1 enough for I5: equality on `where` and `create`, nested writes and raw SQL refused, no access outside a unit? Must `where` name the tenant as well? | Decided (finding 10): yes, once the guard refuses anything it does not recognise, `$queryRawTyped` included (4.1, 4.2). `where` needs the tenant only once a second tenant exists |
| PH2 | The payload vocabulary (5.3): is an `id` that points at a person acceptable without limit, and is the registry check on `permissionKey` enough for R5? | Decided by Hassan 2026-10-03: yes. Person ids are fine, and the registry check on `permissionKey` is enough for R5. `enumOf` values must be literal constants (5.3). He reviews every diff of the event snapshot |
| PH3 | The error reducer of 12.3: is name, Prisma code, SQLSTATE and constraint name the right set to keep? | Decided by Hassan 2026-10-03: yes; field names may stay. Never `message`, `meta.cause`, `detail` or query parameters (12.3) |
| PH4 | One database role for both `APP_ROLE`s in Phase 2. The worker needs `UPDATE (published_at)` on outboxes and the api does not: is a separate worker role required before the first deployed environment? | Decided by Hassan 2026-10-03: yes. Before the first deployed environment, separate api and worker database roles; only the worker may `UPDATE` `published_at` and the delivery columns (8). **Open** until then: Kazem and Mojtaba |

### (c) Inputs to the identity design
| # | Input |
|---|---|
| PN1 | The commit rule (3.1 row 3): `err` commits nothing. A refusal that must persist something is an `ok` outcome of the unit. Followed: identity 6.3 (failed sign-in) |
| PN2 | The order of a use case (3.1 row 5): slow work and facade reads, then at most one read-write unit; read-only units and, where attempts are counted, one reservation unit may come first (Hassan, finding 1). Nothing external happens inside a unit. Decided: identity sends mail by subscribing to its own events (its section 9), which triggers 6.4 in slice 3; the alternative, a mail table read by a job, was not taken |
| PN3 | Repositories take a `MarketContext`, call `tx(market)` on every call and put `marketId` in every `where`, reads by id included; no nested writes (4.1). `Authenticator` and `AuthorisationCheck` each open their own unit and are never called inside one (3.4) |
| PN4 | Jobs: the name, interval and slice of each (answered: 7 and identity 12.2); validity never depends on a job; every job tolerates a double run |
| PN5 | A use case that needs a row lock or other raw SQL brings the raw helper (4.2) in its slice. Decided: identity's "last one" rules (R3) use `isolation: 'serializable'` instead, and so does every writer they count (3.1 row 6; Hassan, finding 8; its 5.5) |
| PN6 | Events: declared with `defineEvent` in `domain/`, re-exported from `contracts/`, registered at bootstrap; payload kinds from 5.3 only; one event per version step (10); the module binds `OutboxWriterFactory.forModule('identity')`. Catalogue: identity 8.2 |
| PN7 | Which tables are aggregate roots (each gets `version`): identity 2.1. The two 409 codes (I12): `conflict.stale` (`StaleAggregateError`) and `conflict.retry` (`TransactionConflictError`: `40001`/`40P01` after four attempts, `55P03` at once); `57014` is a 500 (10; identity 5.2). Owner decision 2026-10-26 (john): three attempts became four, with the widening pause, after four concurrent writers on one customer's address book ran out of three in about 2 % of runs (0 of 160 with four) |

### (d) Points for Kazem (devops-engineer)
| # | Point |
|---|---|
| PK1 | On every application login role (`ALTER ROLE <login> SET`, without `IN DATABASE`; not on `mondapac_app`, not on the migrator), with Mojtaba (spike 6): `statement_timeout` 30 s, `lock_timeout` 3 s (below the 5 s unit timeout, so a lock wait ends as `55P03`, not `P2028`) and `idle_in_transaction_session_timeout` 60 s; the database is the only bound that interrupts a running statement (3.1 row 8). The scheduler's lock transaction sets its own idle timeout to 0 (verified). No login role and no database setting sets `default_transaction_isolation` or `default_transaction_read_only` (ADR-0025) |
| PK2 | The worker in the CI boot probe and in local development (`pnpm dev:worker`); a liveness probe for the worker before the first deployed environment |
| PK3 | Alerting on the outbox age line (6.2) and, later, on dead letters: log-based, Phase 7 |

## 17. Follow-up changes

This document changes no other file. After approval these change, each by its owner, in a PR of
its own where `docs/process/parallel-tracks.md` calls the file shared (PA7):

| File | Change | When |
|---|---|---|
| `docs/design/domain/platform-foundations.md` | Rows 5 to 7 of section 2 and inputs I4, I5, I7, I14 point here; the stamping sentence of 3.6; the layout of 8.1; with the text changes of identity design 15.1 | After G2 (Mohammad), one PR |
| ADR-0023 "Platform amendments from identity G2", written by Ali | Inline notes on ADR-0004 decision 5 (with the reservation unit of 3.1 row 5), ADR-0006 decisions 4 and 7, ADR-0008 decision 2 and ADR-0015 decision 3 (16 a) | In parallel; accepted with the G2 approval |
| `docs/design/data/platform.md` and identity's data design | Mojtaba: the outbox table and grants (PM1, PM2), in slice 1b; the sentence of section 1 on outbox, inbox and `event_delivery` | Identity G2 |
| `apps/api/src/platform/persistence/` (`prisma.service.ts`, `persistence.module.ts`, `database-probe.ts`), new `platform/unit-of-work/`, `events/`, `scheduler/`, `worker/` | 3 and 4: the UnitOfWork and the guard; `connectionTimeoutMillis` 2000 and an explicit `max` on `PrismaPg` (3.1 row 8; Hassan: today `prisma.service.ts` waits for ever); 5 to 8: events, relay, scheduler, worker | 3 and 4: slice 1a; 5 to 8: slice 1b |
| `apps/api/src/platform/config/app-config.ts` and its spec, `apps/api/src/main.ts`, `apps/api/test/support/test-config.ts`, `apps/api/src/platform/logging/logging.module.ts` | `APP_ROLE`; the role branch; the error reducer of 12.3 | The reducer: slice 1a; `APP_ROLE` and the branch: slice 1b |
| `packages/shared-kernel/src/domain-event.ts`, `index.ts` | `DomainEvent`, `PendingEvent`, `defineEvent` | Slice 1b |
| `scripts/check-prisma-boundaries.mjs`, a new generator script, root `package.json` (shared: `db:generate`, `postinstall`, `dev:worker`), `apps/api/package.json` | The model map and the checks of 9; the worker script | The map and checks: slice 1a; the worker script: slice 1b. The root `package.json` lines go in the shared-files PR of PA7 first |
| `apps/api/.dependency-cruiser.cjs`, `eslint.config.mjs` (shared), `apps/api/test/boundaries.spec.ts`, `apps/api/test/boundary-fixtures/`, `apps/api/test/db/platform.db-spec.ts` | Rules 1 to 4 of 12.2; audit rows are written inside a unit of work; the tests of 13 | Slice 1a; rule 3 and the relay, scheduler and role tests with slice 1b |
| `prisma/schema/base.prisma` (`schemas`), `prisma/schema/identity.prisma`, a migration with `down.sql` | The first module schema and `identity.outbox` (Mojtaba signs off; data design M9); `platform.event_delivery` and `identity.inbox` | Slice 1b; slice 3 |
| `.env.example`, `.github/workflows/ci.yml`, the Commands text of `CLAUDE.md` (all shared) | `APP_ROLE`; the worker in the boot probe; `pnpm dev:worker` | Before slice 1b merges, in a PR of its own announced on the board first (PA7); Kazem for CI |
| The database bootstrap and `docs/design/data/platform.md` | Separate api and worker database roles; the outbox `UPDATE (published_at)` and the delivery-column grants for the worker only (PH4) | Before the first deployed environment; Kazem and Mojtaba |
