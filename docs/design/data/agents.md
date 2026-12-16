# Physical data model — `agents` schema (phase 0 data design)

**Author:** Mojtaba (database-designer), with Mohammad (software-architect) — 2026-12-13
**Status:** Phase 0 design, reviewed on 2026-12-13 by Ali (cto), Mohammad, Mojtaba and Hassan
(security-tester); their findings are applied. No Prisma file or migration is written by this
document; each phase's migration still needs Mojtaba's sign-off. It replaces
`docs/modules/agents/data.md` of the unmerged PR #717 (6 Nov 2026): the rate bases, the
seller-entered referral code and the earning-per-delivered-order model of that draft are dropped
by the owner's decisions of 13 Dec 2026 (ADR-0045 decision 8).
**Inputs:** ADR-0045; ADR-0004, ADR-0006, ADR-0007, ADR-0009 (V2, V3, V4), ADR-0026, ADR-0042,
ADR-0054; `docs/design/data/platform.md` section 10; `docs/design/data/commission-payouts.md`;
`docs/design/data/payments.md`; `docs/design/data/identity.md`; the Drive spec as a source of names.

## 1. Conventions

As in `commission_payouts`, `memberships` and `sellers`:

- Schema `agents`; Prisma models `Agents<Name>` with `@@map` and `@@schema("agents")`.
- Ids `uuid` (UUIDv7 from the application). Every table carries `market_id varchar(8)` and
  `tenant_id text` with the shared CHECKs. Same-Market and same-agent are held by composite
  foreign keys to a matching `UNIQUE` on the parent.
- No foreign key leaves the schema: account, seller, seller order, order line and ledger entry ids
  are plain `uuid`, checked through the owning module's facade.
- Instants `timestamptz(6)` in UTC; months are the Market's calendar month (ADR-0005), stored as
  the `date` of the first day.
- Money `bigint` minor units plus `currency char(3)` (CHECK `~ '^[A-Z]{3}$'`); every money rule
  (carry-forward, minimum amount, statements) applies per currency. Rates are basis points.
- Personal data is marked **[PII]**. Codes and contacts are stored only as HMACs with
  `hmac_key_id` (keys rotate per Market; lookups try the current and the previous key).
- Every new table goes into `test/db/expected-privileges.ts`. The API role gets no `DELETE`,
  except on `inbox` for the prune of handled rows (the platform convention). Insert-only tables
  also get a trigger refusing `UPDATE`, `DELETE` and `TRUNCATE`.

## 2. Tables

| Table | Holds | Pattern | Phase / PR |
|---|---|---|---|
| `outbox`, `inbox` | Events (ADR-0006) | Queue | 2 / B1 |
| `join_codes` | Every join code ever issued | Live, write-once content | 2 / B1 |
| `agents` | The agent profile and business identifier | Live root | 2 / B1 |
| `rates` | The agent's rate history | V2 | 2 / B2 |
| `referrals` | Shop-to-agent links over time | V2 | 2 / B2 |
| `commission_lines` | One line per ledger row of a referred shop | V4 (two write-once columns) | 3 / C1 |
| `statements`, `statement_lines`, `statement_sequences` | Monthly statements per currency | V3 | 3 / C2 |
| `threads`, `messages`, `flags` | Conversation and issue flags | Live; V4; live | 4 / D2 |

The agent's access state (`active`, `suspended`) is held by `identity` in a new table modelled on
`identity.seller_access` (ADR-0022), so sign-in reads committed state in its own schema; `agents`
asks `identity` to change it and keeps no copy.

### 2.1 `join_codes`
| Column | Type | Null | Notes |
|---|---|---|---|
| `code_id` | uuid | no | PK; `UNIQUE (market_id, code_id)` (FK target) |
| `invitation_id` | uuid | no | the identity invitation of kind `agent`; `UNIQUE (market_id, invitation_id)`: the join finds the row by the link token's invitation |
| `code_hmac`, `email_hmac` | bytea | no | `UNIQUE (market_id, code_hmac)`: a code value is never reissued |
| `hmac_key_id` | text | no | the key that made both HMACs |
| `starting_rate_bps` | integer | yes | CHECK `BETWEEN 0 AND 10000`; bounded again by the settings maximum in the domain |
| `issued_by` | uuid | no | senior admin account |
| `issued_at`, `expires_at` | timestamptz(6) | no | CHECK `expires_at > issued_at`; never after the invitation's expiry |
| `failed_attempts` | smallint | no | CHECK `BETWEEN 0 AND 5`; at 5 the code is dead |
| `reserved_until`, `reserved_account_id` | timestamptz(6), uuid | yes | the 10-minute reservation for one account, taken with `SELECT ... FOR UPDATE`; CHECK both null or both set |
| `redeemed_at`, `redeemed_account_id` | timestamptz(6), uuid | yes | CHECK both null or both set |
| `closed_at` | timestamptz(6) | yes | set when the code is redeemed, revoked, expired or dead; CHECK `redeemed_at IS NULL OR closed_at IS NOT NULL` |
| `revoked_at`, `revoked_by` | timestamptz(6), uuid | yes | CHECK both null or both set; CHECK not both redeemed and revoked |

Partial unique `(market_id, email_hmac) WHERE closed_at IS NULL`: one open code per email; the
issue use case closes an expired or dead code of the same email in the same unit before inserting
the new one. Privileges: `SELECT, INSERT, UPDATE (failed_attempts, reserved_until,
reserved_account_id, redeemed_at, redeemed_account_id, closed_at, revoked_at, revoked_by)`; a
trigger keeps the hashes, key id, rate, issuer and lifetime unchanged and never clears
`closed_at`, `redeemed_at` or `revoked_at`.

### 2.2 `agents`
| Column | Type | Null | Notes |
|---|---|---|---|
| `agent_id` | uuid | no | PK; `UNIQUE (market_id, agent_id)` (FK target) |
| `account_id` | uuid | no | identity account; `UNIQUE (market_id, account_id)` |
| `display_name` | text | no | **[PII]** CHECK `char_length BETWEEN 1 AND 120`, no control or bidi characters (domain); overwritten with a placeholder when the agent account is erased (owed with erasure) |
| `identifier_scheme` | text | yes | the Market's business-identifier scheme (AU: `abn`), CHECK `~ '^[a-z0-9-]{2,32}$'` |
| `identifier_sealed` | text | yes | **[PII]** the business identifier, the `v1.` envelope of the platform subject key service under the agent account's key (label `agents.agent.identifier`); validated by the Market's scheme (owner Q3: required) |
| `identifier_hmac` | bytea | yes | HMAC index (with `hmac_key_id`) to find duplicates without opening the value; partial index where not null |
| `hmac_key_id` | text | yes | the agents key that made the HMAC (`k1`..`k999`) |
| `tax_registered` | boolean | no | the agent's declaration (AU: GST-registered); copied onto each statement |
| `erased_at` | timestamptz(6) | yes | CHECK `(erased_at IS NULL) = (identifier_sealed IS NOT NULL)`, and the same for scheme and HMAC: erasure clears the identifier once no statement is open |
| `time_zone` | text | no | IANA id, for display only (statements use the Market zone) |
| `joined_via_code_id` | uuid | no | FK `(market_id, joined_via_code_id)` -> `join_codes (market_id, code_id)` |
| `version` | integer | no | optimistic lock, CHECK `>= 1` |
| `created_at`, `updated_at` | timestamptz(6) | no | |

The identifier is shown masked under `agents.agent.view`; the full value only through
`agents.agent.reveal-identifier` (rate-limited, audited); it never enters an audit payload or an
event. Privileges: `SELECT, INSERT, UPDATE (display_name, identifier_scheme, identifier_sealed,
identifier_hmac, hmac_key_id, tax_registered, erased_at, time_zone, version, updated_at)`. Built in
B1 part 3b (migration `20261216130000_agents_join`), with the agents outbox.

### 2.3 `rates` (V2)
`rate_id` uuid PK; `agent_id` FK -> `agents`; `rate_bps integer` CHECK `BETWEEN 0 AND 10000`;
`valid_from`, `valid_to` (null = open), CHECK `valid_to IS NULL OR valid_to > valid_from`;
`set_by uuid`, `reason text` (CHECK 1 to 500 characters).
`UNIQUE (market_id, agent_id, rate_id, rate_bps)` (FK target that freezes the snapshot).
`EXCLUDE USING gist (market_id WITH =, agent_id WITH =, tstzrange(valid_from, valid_to, '[)') WITH &&)`
(`btree_gist` is already in schema `extensions`). A new rate closes the open row at the same instant
in one unit. Privileges: `SELECT, INSERT, UPDATE (valid_to)`; a trigger writes `valid_to` once and
never in the past.

### 2.4 `referrals` (V2)
`referral_id` uuid PK; `agent_id` FK -> `agents`; `seller_id uuid` (checked through `sellers`);
`starts_at` (backdated at most the settings value), `ends_at` (null = open), CHECK
`ends_at IS NULL OR ends_at > starts_at`; `started_by uuid`, `start_reason text` (1 to 500);
`end_reason text` CHECK `IN ('ended', 'reassigned', 'agent-suspended')`, `ended_by uuid`; CHECK
`(ends_at IS NULL) = (end_reason IS NULL)` and `(ends_at IS NULL) = (ended_by IS NULL)`.
`UNIQUE (market_id, agent_id, referral_id, seller_id)` (FK target).
`EXCLUDE USING gist (market_id WITH =, seller_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)`:
a shop has at most one agent at any instant; a reassignment ends one and starts the next at the same
instant. Self-referral is refused in the domain through `identity.ownAccountTiedToSeller`.
Privileges: `SELECT, INSERT, UPDATE (ends_at, end_reason, ended_by)`; a trigger writes them once.

### 2.5 `commission_lines` (V4)
| Column | Type | Null | Notes |
|---|---|---|---|
| `line_id` | uuid | no | PK; `UNIQUE (market_id, agent_id, line_id)` (FK target for refunds) and `UNIQUE (market_id, agent_id, currency, line_id)` (FK target for `statement_lines`) |
| `ledger_entry_id` | uuid | no | `UNIQUE (market_id, ledger_entry_id)`: one line per ledger row (idempotency; a replay with different content is refused) |
| `agent_id` | uuid | no | FK -> `agents` |
| `referral_id`, `seller_id` | uuid | no | FK `(market_id, agent_id, referral_id, seller_id)` -> `referrals` |
| `rate_id`, `rate_bps` | uuid, integer | no | FK `(market_id, agent_id, rate_id, rate_bps)` -> `rates` (the snapshot must match) |
| `seller_order_id`, `order_line_id` | uuid | no | plain ids from the ledger row |
| `kind` | text | no | CHECK `IN ('sale', 'refund', 'chargeback')` (ledger `commission`; ledger `refund-commission` or `refund-base`; the dispute debit of a seller order whose anchor reports `disputeLost`) |
| `reverses_line_id` | uuid | yes | CHECK `(kind = 'sale') = (reverses_line_id IS NULL)`; FK `(market_id, agent_id, reverses_line_id)` -> this table |
| `base_amount` | bigint | no | ledger `baseAmount`, CHECK `>= 0` |
| `platform_commission` | bigint | no | ledger `amount` (0 for `refund-base`), CHECK `>= 0` |
| `amount` | bigint | no | CHECK `(kind = 'sale' AND amount >= 0 AND amount <= platform_commission) OR (kind IN ('refund', 'chargeback') AND amount <= 0)` |
| `currency` | char(3) | no | the ledger row's currency |
| `occurred_at`, `recorded_at` | timestamptz(6) | no | the sale or refund instant (decides the month the agent sees); when recorded |
| `billable_at` | timestamptz(6) | yes | write-once: release of the seller order's payout (Q2); a refund line copies its sale line's |
| `statement_id` | uuid | yes | the live statement that billed it; FK `(market_id, agent_id, currency, statement_id)` -> `statements`; CHECK `statement_id IS NULL OR billable_at IS NOT NULL` |

Rules held in the domain and tested on AU and ZZ (ADR-0045 decision 8): sale =
`min(round-half-away-from-zero(base × rate / 10000), platform_commission)`; refund =
`earnedBefore − earnedAfter`, `earnedAfter` the sale formula on the base still unrefunded,
`max(0, sale base − Σ refund bases)`, and the commission in proportion (refund bases are
informational and may sum above the sale base, `docs/design/domain/commission-payouts.md` 4.8; a
test covers that over-sum), so a full refund leaves zero and the sum is never below zero. The refund
uses the sale line's agent, referral and rate, and the sale line is locked (`SELECT ... FOR
UPDATE`) while the refund line is written. A chargeback lost after the sale line was billed (owner
decision, 13 Dec 2026 11:24Z) takes back what the sale line still holds, in full, as a
`chargeback` line billed in the next statement; before billing, Q2 already keeps the line unbilled. A line is billed in the statement whose close instant
is after its `billable_at`; a refund of a billed sale goes into the next statement.
Indexes: `(market_id, agent_id, currency, billable_at) WHERE statement_id IS NULL AND billable_at
IS NOT NULL` (month close); `(market_id, seller_order_id) WHERE billable_at IS NULL` (release job);
`(market_id, reverses_line_id) WHERE reverses_line_id IS NOT NULL`; `(market_id, agent_id,
seller_id, occurred_at)` (the Q4 monthly view). Privileges: `SELECT, INSERT, UPDATE (billable_at,
statement_id)`; a trigger refuses any other change, writes `billable_at` once, and sets
`statement_id` only from null; it allows `statement_id` back to null only in the unit where that
statement becomes `void`, after which the line may be billed again.

### 2.6 `statements`, `statement_lines` and `statement_sequences` (V3)
`statements`: `statement_id` uuid PK; `UNIQUE (market_id, agent_id, currency, statement_id)`;
`agent_id` FK; `number` from `statement_sequences` (`UNIQUE (market_id, number)`);
`period_month date` (CHECK day 1); partial unique `(market_id, agent_id, period_month, currency)
WHERE status <> 'void'`; `net_sales`, `commission`, `tax`, `total` bigint (CHECK
`total = commission + tax AND total > 0`; at or under the settings minimum the lines stay
unbilled and carry forward, per currency); `currency`; snapshots `tax_registered`,
`supplier_name`, `supplier_identifier_sealed` (for the recipient-created tax invoice); `status`
CHECK `IN ('closed', 'approved', 'paid', 'void')`; `approved_by`, `approved_at` (CHECK both null
or both set); `paid_via` CHECK `IN ('transfer', 'manual')`; `transfer_instruction_key`;
`payment_reference` (1 to 120); `paid_by`, `paid_at`; CHECKs `(status = 'paid') = (paid_at IS NOT
NULL)`, `(status = 'paid') = (paid_via IS NOT NULL)`, `(paid_via = 'transfer') = (transfer_instruction_key IS NOT NULL)`, `(paid_via = 'manual')
= (payment_reference IS NOT NULL)`, `paid_by IS DISTINCT FROM approved_by`; `version`.
Tax is worked out at close (C2), so amounts never change after `closed`; F2 only adds the invoice
document and the transfer. A trigger allows only forward moves (`void` only from `closed`).

`statement_lines` (insert-only): `(market_id, statement_id, line_id)` PK with FKs `(market_id,
agent_id, currency, statement_id)` -> `statements` and `(market_id, agent_id, currency, line_id)`
-> `commission_lines`, so a line's currency always matches its statement. It keeps the history when a statement is voided; `commission_lines.statement_id`
points to the live statement only and is cleared by the void in the same unit (the one exception
to write-once, done by the trigger only for a `void`).

Privileges: `statements` `SELECT, INSERT, UPDATE (status, approved_by, approved_at, paid_via,
transfer_instruction_key, payment_reference, paid_by, paid_at, version)`; `statement_lines`
`SELECT, INSERT`; `statement_sequences` `SELECT, INSERT, UPDATE (next_number)`.

### 2.7 `threads`, `messages`, `flags` (conversation)
- `threads`: `thread_id` PK; `UNIQUE (market_id, agent_id, thread_id)`; `agent_id` FK;
  `seller_id` uuid null (only a shop with a referral of that agent, checked in the domain);
  `subject` (1 to 200); unread counters per side; `version`. Privileges `SELECT, INSERT, UPDATE
  (unread counters, version)`.
- `messages` (V4): `message_id` PK; FK `(market_id, agent_id, thread_id)` -> `threads`;
  `author_side` CHECK `IN ('agent', 'admin')`; `author_account_id` (never returned to the agent);
  `body text` CHECK `char_length BETWEEN 1 AND 4000`; plain text, no control or bidi characters
  (domain); `created_at`. Insert-only trigger. Index `(market_id, thread_id, message_id)` for
  `messages?after=`.
- `flags`: `flag_id` PK; FK -> `threads`; `raised_by_side`; `status` CHECK
  `IN ('open', 'acknowledged', 'resolved')`; `assignee_account_id`; `resolution_note` (0 to
  1000); forward-only trigger. Privileges `SELECT, INSERT, UPDATE (status, assignee_account_id,
  resolution_note, version)`.
Foreign keys inside the schema close a Drive security item. The per-account write limit is a new
PostgreSQL rate-limit class `agent-conversation-write` (ADR-0054: per-subject classes stay in
PostgreSQL and fail closed).

## 3. Events (outbox)
`agents.agent-joined.v1`, `agents.agent-status-changed.v1`, `agents.rate-set.v1`,
`agents.referral-started.v1`, `agents.referral-ended.v1`, `agents.statement-approved.v1`,
`agents.statement-paid.v1`. Ids only, no amount, name or identifier. `outbox` privileges as the
platform convention (`UPDATE (published_at, ...)`). Consumed: `commission-payouts.ledger-recorded.v1`
(C1), read back through `CommissionPayoutsAgentsFacade.agentLedgerRows`; the Q2 release is a
scheduled job calling `payoutAnchors` in batches of 100.

## 4. Migrations
- Phase 1 A1 (`identity`): the population CHECKs of `accounts`, `sessions` and `sign_in_records`,
  and `invitations_kind_check` gain `agent`; `invitations_seller_id_check` becomes
  `(kind IN ('admin', 'agent')) = (seller_id IS NULL)`; `role_id` drops NOT NULL with the CHECK
  `(kind = 'agent') = (role_id IS NULL)`; a new agent access-state table modelled on `seller_access`; the audit
  actor type stays `USER`. Each CHECK is dropped and re-added `NOT VALID` with
  `SET lock_timeout = '5s'` in one migration, and validated by `VALIDATE CONSTRAINT` in a second
  migration (one Prisma migration is one transaction, so splitting them is what keeps the lock
  short). The down migration refuses while an `agent` row exists.
- Phase 3 C0 (`commission_payouts`): the ledger kind `refund-base` (amount 0, `baseAmount` set)
  and its CHECK; no change to seller balances.
- Phase 2 onwards (`agents`): one migration per PR for its tables, each with `down.sql` and
  `pnpm db:check-reversible`.
- Phase 6 F1 (`payments`): `connected_accounts` (primary key becomes `(market_id, payee_kind,
  payee_id)`), `transfer_executions` and `payout_account_changes` (and its foreign key) move from
  `seller_id` to `payee_kind` CHECK `IN ('seller', 'agent')` plus `payee_id`, backfilled `seller`;
  tombstones keep `(payee_kind IS NULL) = (payee_id IS NULL)`. Its own note in
  `docs/design/data/payments.md`.

## 5. Volume and retention
Small: agents in the hundreds per Market, lines one per ledger row of a referred shop. Statements,
lines and messages are financial or audit records and are never deleted; an agent who leaves is
suspended, not removed. The business identifier is erased (`erased_at`) under `identity`'s
deletion rules once no statement is open; statements keep their own snapshot for the tax record.

## 6. Admin settings: Settings › Marketing › Agents
Owner request of 13 Dec 2026 10:32Z (ADR-0045 decision 9, amending ADR-0026 decision 9 for these
values). Every value is a definition in the `settings` store (no table in `agents`), read by
`agents` through its own port with the safe value on any error. Each setting has its own
`settings.<code>.view` and `.manage` keys (ADR-0042 decision 2). Codes start with `agents-`.
Protected settings need a senior admin, in-place TOTP step-up and send the senior-admin mail of
ADR-0026 decision 10. Money values are stored as `<ISO 4217>:<minor units>`, with their own audit
action, as `monthly-revenue-target` is. A default and its maximum are checked together in one unit
against the stored value of the other.

| Code | Meaning | Default | Bounds (admin) | Safe value | Protected |
|---|---|---|---|---|---|
| `agents-enabled` | Module on: codes, joins, new lines, portal open. Off keeps all data, stops new codes and joins, closes the portal; lines already recorded stay | off | on/off | off | yes |
| `agents-payout-automatic` | Pay approved statements by Stripe transfer | off (until the tax adviser answers) | on/off | off | yes |
| `agents-payout-manual` | Allow the manual mark-paid fallback | off (until the tax adviser answers) | on/off | off | yes |
| `agents-default-rate-bps` | Rate given to a new agent when the code carries none | 1000 (10 %) | 0 to the maximum | 0 | yes |
| `agents-max-rate-bps` | Highest rate an admin may set for one agent | 3000 (30 %) | 0 to 10000 (hard bound in Market config) | 0 | yes |
| `agents-code-ttl-hours` | Default lifetime of a join code | 72 | 1 to the maximum | 24 | no |
| `agents-code-max-ttl-hours` | Longest lifetime an admin may pick | 168 | 1 to 168 (hard bound) | 24 | yes |
| `agents-referral-backdate-days` | How far back a referral may start | 30 | 0 to 90 | 0 | yes |
| `agents-statement-close-day` | Day of the month (Market zone) the previous month closes | 1 | 1 to 28 | 1 | no |
| `agents-statement-min-amount` | Below this total a month rolls into the next (per currency) | `AUD:2000` in AU | 0 to 100000 minor units | 100000 minor units | yes |
| `agents-negative-balance-alert-months` | Months a negative balance may carry before admins are alerted | 3 | 1 to 12 | 1 | no |
| `agents-payout-day` | Day of the month approved statements are paid (after seller payouts) | 10 | 1 to 28 | 28 | yes |
| `agents-conversation-writes-per-hour` | Messages one account may send per hour | 30 | 1 to 300 | 10 | no |

Shown on the page but not editable (fixed rules): the business identifier is required (Q3), the
second factor is required for agents, approval before payment (until the phase 6 review), the
per-line cap at the platform commission (Q1), the release gate (Q2), message length 4000. A changed
default rate applies to agents created afterwards; a lower maximum does not rewrite existing rates,
and the page shows how many agents are above it. Built in phase 2 (API, with B1) and phase 4 D1
(screen).

As built in B1 (`docs/modules/settings/notes.md`, section Agents): one protected key pair for the
whole page (`settings.agents.view|manage`, as the other settings pages), so every value is changed
with the two-step code; the bounds above are hard bounds in code; the minimum amount is stored as
minor units applied per currency.
