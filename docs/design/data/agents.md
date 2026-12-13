# Physical data model — `agents` schema (phase 0 data design)

**Author:** Mojtaba (database-designer), with Mohammad (software-architect) — 2026-12-13
**Status:** Phase 0 design for review by Ali (cto), Mohammad, Mojtaba and Hassan (security-tester).
No Prisma file or migration is written by this document; each phase's migration still needs
Mojtaba's sign-off. It replaces `docs/modules/agents/data.md` of the unmerged PR #717 (6 Nov 2026):
the rate bases, the seller-entered referral code and the earning-per-delivered-order model of that
draft are dropped by the owner's decisions of 13 Dec 2026 (ADR-0045 decision 8).
**Inputs:** ADR-0045; ADR-0004, ADR-0006, ADR-0007, ADR-0009 (V2, V3, V4), ADR-0026, ADR-0042;
`docs/design/data/platform.md` section 10 (roles and grants); `docs/design/data/commission-payouts.md`;
`docs/design/data/payments.md`; the Drive spec (`agents.prisma`, migrations
`20261207060000` to `20261207060200`) as a source of names only.

## 1. Conventions

As in `commission_payouts`, `memberships` and `sellers`:

- Schema `agents`; Prisma models `Agents<Name>` with `@@map` and `@@schema("agents")`.
- Ids `uuid` (UUIDv7 from the application). Every table carries `market_id varchar(8)` and
  `tenant_id text` with the shared CHECKs. Same-Market is held by composite foreign keys on
  `(market_id, <id>)` to a `UNIQUE (market_id, <id>)` on the parent.
- No foreign key leaves the schema: account, seller, seller order and ledger entry ids are plain
  `uuid`, checked through the owning module's facade.
- Instants `timestamptz(6)` in UTC; months are the Market's calendar month (ADR-0005), stored as
  the `date` of the first day.
- Money `bigint` minor units plus `currency char(3)` (CHECK `~ '^[A-Z]{3}$'`). Rates are integer
  basis points.
- Personal data is marked **[PII]**. Codes and contacts are stored only as HMACs (key from the
  secret store, rotated per Market).
- Every new table goes into `test/db/expected-privileges.ts`; the API role gets no `DELETE` on any
  table of this schema; insert-only tables also get a trigger refusing `UPDATE`, `DELETE` and
  `TRUNCATE`.

## 2. Tables

| Table | Holds | Pattern | Phase / PR |
|---|---|---|---|
| `outbox`, `inbox` | Events (ADR-0006) | Queue | 2 / B1 |
| `agents` | The agent profile and tax details | Live root | 2 / B1 |
| `join_codes` | Every join code ever issued | Live, write-once content | 2 / B1 |
| `rates` | The agent's rate history | V2 | 2 / B2 |
| `referrals` | Shop-to-agent links over time | V2 | 2 / B2 |
| `commission_lines` | One line per ledger row of a referred shop | V4 (two write-once columns) | 3 / C1 |
| `statements`, `statement_sequences` | Monthly statements | V3 | 3 / C2 |
| `threads`, `messages`, `flags` | Conversation and issue flags | Live; V4; live | 4 / D2 |

The agent's access state (`active`, `suspended`) is held by `identity` with the account, as the
seller's is (ADR-0022), so sign-in reads committed state in its own schema; `agents` asks
`identity` to change it and keeps no copy.

### 2.1 `agents`
| Column | Type | Null | Notes |
|---|---|---|---|
| `agent_id` | uuid | no | PK; `UNIQUE (market_id, agent_id)` (FK target) |
| `account_id` | uuid | no | identity account; `UNIQUE (market_id, account_id)` |
| `display_name` | text | no | **[PII]** CHECK `char_length BETWEEN 1 AND 120`, no control or bidi characters (checked in the domain) |
| `abn` | text | no | **[PII]** (a sole trader's ABN identifies a person). CHECK `~ '^[0-9]{11}$'`; checksum in the domain. Owner Q3: required |
| `gst_registered` | boolean | no | from the agent's declaration at join; shown on statements |
| `time_zone` | text | no | IANA id (statements use the Market zone; this is for display) |
| `joined_via_code_id` | uuid | no | FK `(market_id, joined_via_code_id)` -> `join_codes` |
| `version` | integer | no | optimistic lock, CHECK `>= 1` |
| `created_at`, `updated_at` | timestamptz(6) | no | |

Privileges: `SELECT, INSERT, UPDATE (display_name, abn, gst_registered, time_zone, version, updated_at)`.

### 2.2 `join_codes`
| Column | Type | Null | Notes |
|---|---|---|---|
| `code_id` | uuid | no | PK |
| `code_hmac` | bytea | no | `UNIQUE (market_id, code_hmac)`: a code value is never reissued |
| `email_hmac` | bytea | no | the one email the code is for |
| `invitation_id` | uuid | no | the identity invitation sent with it |
| `starting_rate_bps` | integer | yes | CHECK `BETWEEN 1 AND 10000`; bounded again by the settings maximum in the domain |
| `issued_by` | uuid | no | senior admin account |
| `issued_at`, `expires_at` | timestamptz(6) | no | CHECK `expires_at > issued_at` |
| `failed_attempts` | smallint | no | CHECK `BETWEEN 0 AND 5`; at 5 the code is dead |
| `reserved_until` | timestamptz(6) | yes | the 10-minute reservation during the join; taken with `SELECT ... FOR UPDATE` |
| `redeemed_at`, `redeemed_account_id` | timestamptz(6), uuid | yes | CHECK both null or both set |
| `revoked_at`, `revoked_by` | timestamptz(6), uuid | yes | CHECK both null or both set; CHECK not both redeemed and revoked |

Partial unique `(market_id, email_hmac) WHERE redeemed_at IS NULL AND revoked_at IS NULL`: one open
code per email. Privileges: `SELECT, INSERT, UPDATE (failed_attempts, reserved_until, redeemed_at,
redeemed_account_id, revoked_at, revoked_by)`; a trigger keeps the hashes, rate, issuer and
lifetime unchanged and refuses to clear `redeemed_at` or `revoked_at`.

### 2.3 `rates` (V2)
`rate_id` uuid PK; `agent_id` FK -> `agents`; `rate_bps integer` CHECK `BETWEEN 0 AND 10000`;
`valid_from`, `valid_to` (null = open) with CHECK `valid_to IS NULL OR valid_to > valid_from`;
`set_by uuid`, `reason text` (CHECK 1 to 500 characters).
`EXCLUDE USING gist (market_id WITH =, agent_id WITH =, tstzrange(valid_from, valid_to, '[)') WITH &&)`
(`btree_gist` is already in schema `extensions`). A new rate closes the open row at the same instant
in one unit. Privileges: `SELECT, INSERT, UPDATE (valid_to)`; a trigger refuses any other change
and a `valid_to` in the past.

### 2.4 `referrals` (V2)
`referral_id` uuid PK; `agent_id` FK -> `agents`; `seller_id uuid` (checked through `sellers`);
`starts_at` (backdated at most the settings value), `ends_at` (null = open);
`started_by uuid`, `start_reason text`, `end_reason text` CHECK `IN ('ended', 'reassigned',
'agent-suspended')`, `ended_by uuid`; CHECK `(ends_at IS NULL) = (end_reason IS NULL)`.
`EXCLUDE USING gist (market_id WITH =, seller_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)`:
a shop has at most one agent at any instant; a reassignment ends one and starts the next at the
same instant. Self-referral is refused in the domain through `identity.ownAccountTiedToSeller`.
Privileges: `SELECT, INSERT, UPDATE (ends_at, end_reason, ended_by)`.

### 2.5 `commission_lines` (V4)
| Column | Type | Null | Notes |
|---|---|---|---|
| `line_id` | uuid | no | PK |
| `ledger_entry_id` | uuid | no | `UNIQUE (market_id, ledger_entry_id)`: one line per ledger row (idempotency; a replay with different content is refused) |
| `agent_id`, `referral_id`, `rate_id` | uuid | no | FKs -> `agents`, `referrals`, `rates`, all with `market_id` |
| `seller_id`, `seller_order_id` | uuid | no | plain ids |
| `kind` | text | no | CHECK `IN ('sale', 'refund')` (from ledger kinds `commission`, `refund-commission`) |
| `reverses_line_id` | uuid | yes | CHECK `(kind = 'refund') = (reverses_line_id IS NOT NULL)`; FK to the sale line |
| `base_amount` | bigint | no | ledger `baseAmount` (net sales of the row), CHECK `>= 0` |
| `platform_commission` | bigint | no | ledger `amount` of the row, CHECK `>= 0` |
| `rate_bps` | integer | no | copied from `rate_id` (snapshot) |
| `amount` | bigint | no | signed: sale `>= 0`, refund `<= 0`; CHECK `abs(amount) <= platform_commission` (Q1) |
| `currency` | char(3) | no | the seller order's currency |
| `occurred_at`, `recorded_at` | timestamptz(6) | no | the sale or refund instant; when recorded |
| `billable_at` | timestamptz(6) | yes | write-once: set when the seller order's payout is released (Q2) |
| `statement_id` | uuid | yes | write-once: the statement that billed it; CHECK `statement_id IS NULL OR billable_at IS NOT NULL` |

Rules held in the domain and tested: sale amount =
`min(round-half-away-from-zero(base × rate / 10000), platform_commission)`; a refund line takes
back `min(round-half-away-from-zero(refund base × sale rate / 10000), refund's platform commission,
what the sale line still holds)`, so the sum of a sale and its refunds is never below zero. The rate
is the one in force at `occurred_at` of the sale, never today's. A refund of an already billed sale
is billed in the next statement.
Index `(market_id, agent_id, statement_id, billable_at)` for the month close; index
`(market_id, seller_order_id) WHERE billable_at IS NULL` for the release job. Privileges:
`SELECT, INSERT, UPDATE (billable_at, statement_id)`; a trigger refuses any other change and a
second write of either column.

**Open point for C1 (Mohammad):** when the platform bears a refund, the ledger posts no
`refund-commission` row. Net sales should still drop. C1 decides whether `agents` also consumes
`ordering.refund-succeeded.v1` for that case or `commission-payouts` exposes the refunded base.

### 2.6 `statements` and `statement_sequences` (V3)
`statements`: `statement_id` uuid PK; `agent_id` FK; `number` (per Market sequence from
`statement_sequences`, `UNIQUE (market_id, number)`); `period_month date` (CHECK day 1);
`UNIQUE (market_id, agent_id, period_month, currency)`; `net_sales`, `commission`, `gst`, `total`
bigint (CHECK `total = commission + gst`, `total > 0`; no statement at or below zero, those lines
stay unbilled and carry forward); `currency`; `gst_registered` snapshot; `status` CHECK
`IN ('closed', 'approved', 'paid', 'void')`; `approved_by/at`; `paid_via` CHECK
`IN ('transfer', 'manual')`; `transfer_instruction_key` (phase 6) or `payment_reference`
(manual, required, CHECK 1 to 120 characters); `paid_at`; `version`.
A trigger allows only forward status moves and never changes amounts or lines after `closed`.
Status history goes into the audit log. Privileges: `SELECT, INSERT, UPDATE (status, approved_by,
approved_at, paid_via, transfer_instruction_key, payment_reference, paid_at, version)`.

### 2.7 `threads`, `messages`, `flags` (conversation)
- `threads`: `thread_id` PK; `agent_id` FK; `seller_id` uuid null (only a shop with a referral of
  that agent, checked in the domain); `subject` (1 to 200); unread counters per side; `version`.
- `messages` (V4): `message_id` PK; FK `(market_id, thread_id)` -> `threads`; `author_side` CHECK
  `IN ('agent', 'admin')`; `author_account_id` (never returned to the agent for the admin side);
  `body text` CHECK `char_length BETWEEN 1 AND 4000`; plain text, no control or bidi characters
  (domain); `created_at`. Insert-only trigger. Index `(market_id, thread_id, message_id)` for
  `messages?after=`.
- `flags`: `flag_id` PK; FK -> `threads`; `raised_by_side`; `status` CHECK
  `IN ('open', 'acknowledged', 'resolved')`; `assignee_account_id`; `resolution_note` (0 to 1000);
  forward-only trigger.
Foreign keys inside the schema close a Drive security item. The per-account write limit is held
by the Redis counters of ADR-0054.

## 3. Events (outbox)
`agents.agent-joined.v1`, `agents.agent-status-changed.v1`, `agents.rate-set.v1`,
`agents.referral-started.v1`, `agents.referral-ended.v1`, `agents.statement-approved.v1`,
`agents.statement-paid.v1`. Ids only, no amount, name or ABN (as `ledger-recorded.v1`).
Consumed: `commission-payouts.ledger-recorded.v1` (C1), plus the release check of Q2 by a
scheduled job reading `sellerOrderPayoutAnchor`.

## 4. Migrations
- Phase 1 A1: `identity` CHECKs gain `agent` (accounts, sessions, sign-in records), each added
  `NOT VALID` then `VALIDATE CONSTRAINT` in a second statement, so the large identity tables take
  no long lock. Reversible: the down migration refuses while an `agent` row exists.
- Phase 2 onwards: one migration per PR for the tables of that PR, each with `down.sql` and
  `pnpm db:check-reversible`.
- Phase 6 F1: `payments` generalises `connected_accounts` and `transfer_executions` to a payee
  (`payee_kind` CHECK `IN ('seller', 'agent')`, `payee_id`), backfilling `seller` for every row,
  with its own data design note in `docs/design/data/payments.md`.

## 5. Volume and retention
Small: agents in the hundreds per Market, lines one per ledger row of a referred shop. Statements,
lines and messages are financial or audit records and are never deleted; an agent who leaves is
suspended, not removed. Personal data (name, ABN) follows the account's deletion rules of
`identity` once no unpaid statement is open.

## 6. Admin settings: Settings › Marketing › Agents
Owner request of 13 Dec 2026 10:32Z (ADR-0045 decision 9). Every value is a definition in the
`settings` store (no table in `agents`), read by `agents` through its own port with the safe value
on any error. Codes start with `agents-`. Money values are minor units of the Market currency.
Edit keys are declared per setting group; the two switches and every money value are **protected**
(senior admin, in-place TOTP step-up, senior-admin mail of ADR-0026 decision 10).

| Code | Meaning | Default | Bounds (admin) | Safe value | Protected |
|---|---|---|---|---|---|
| `agents-enabled` | Module on: codes, joins, new lines, portal open. Off keeps all data, stops new codes and joins, closes the portal; lines already recorded stay | off | on/off | off | yes |
| `agents-payout-automatic` | Pay approved statements by Stripe transfer | off (until the tax adviser answers) | on/off | off | yes |
| `agents-payout-requires-approval` | An admin approves a statement before it is paid | on | on/off | on | yes |
| `agents-default-rate-bps` | Rate given to a new agent when the code carries none | 1000 (10 %) | 0 to the maximum | 0 | yes |
| `agents-max-rate-bps` | Highest rate an admin may set for one agent | 3000 (30 %) | 0 to 10000 (hard bound in Market config) | 0 | yes |
| `agents-code-ttl-hours` | Default lifetime of a join code | 72 | 1 to the maximum | 24 | no |
| `agents-code-max-ttl-hours` | Longest lifetime an admin may pick | 168 | 1 to 720 | 24 | no |
| `agents-referral-backdate-days` | How far back a referral may start | 30 | 0 to 90 | 0 | yes |
| `agents-statement-close-day` | Day of the month (Market zone) the previous month closes | 1 | 1 to 28 | 1 | no |
| `agents-statement-min-amount` | Below this total a month rolls into the next | 2000 (20.00) | 0 to 100000 | 100000 | yes |
| `agents-negative-balance-alert-months` | Months a negative balance may carry before admins are alerted | 3 | 1 to 12 | 1 | no |
| `agents-payout-day` | Day of the month approved statements are paid (after seller payouts) | 10 | 1 to 28 | 28 | yes |
| `agents-conversation-writes-per-hour` | Messages one account may send per hour | 30 | 1 to 300 | 10 | no |

Shown on the page but not editable (fixed rules, not settings): ABN required (owner Q3), second
factor required for agents (ADR-0045 decision 4), the per-line cap at the platform commission
(Q1), the release gate (Q2), message length 4000. A changed default rate applies to agents created
afterwards; a lower maximum does not rewrite existing rates, and the page shows how many agents are
above it. The page is built in phase 2 (API, with B1) and phase 4 D1 (screen).
