# Physical data model: `customers` account deletion requests

**Ground truth:** `docs/modules/customers/notes.md` (packages 5a and 5b); `docs/design/data/platform.md`
(10.2 grants).
**Files:** `prisma/schema/customers.prisma`,
`prisma/migrations/20261027180000_customers_account_deletion_requests/` (package 5c adds the admin columns in `20261029140000_customers_account_deletion_admin/`).

This note covers `customers.account_deletion_requests` only (the address book and the
`account_deletion_settings` history are described in `notes.md`). The table carries `market_id` and
`tenant_id`, and every statement the application sends is scoped to the request's Market.

## 1. `account_deletion_requests`

One row per buyer request to delete their account. A buyer's own request holds **no personal data**:
ids, a status, the waiting period and instants. An admin's request (package 5c) also holds two
admin-entered text columns, `ticket_ref` and `reason`, which are **possible personal data** (an admin
can type a name or a phone number into either): the `reason` is redacted when the request closes
(section 5), the ticket reference is kept as the audit link to the support system. `account_id` is a
plain id (no foreign key) and means nothing once the account is erased. The row is **kept after completion as the audit record** that the erasure
was asked for and carried out; the application role cannot delete it.

| Column | Meaning |
|---|---|
| `id` | UUID, the request (the aggregate id of its three events) |
| `market_id`, `tenant_id` | Scope (ADR-0003, ADR-0001) |
| `account_id` | The customer account (identity), no foreign key |
| `status` | `pending`, `executing`, `cancelled`, `completed` (CHECK) |
| `waiting_period_days` | The wait in force when requested (7 to 90); the request keeps it |
| `requested_at`, `scheduled_for` | UTC instants; `scheduled_for` is after `requested_at` |
| `claimed_at` | When the job claimed it; set while `executing` and kept once `completed` |
| `cancelled_at`, `cancel_reason` | Set with `cancelled` only; reason `customer`, `sign-in` or `admin` |
| `completed_at` | Set with `completed` only |
| `requested_by` | `customer` (default) or `admin` (package 5c, CHECK) |
| `admin_account_id`, `ticket_ref`, `reason` | Set with `requested_by = 'admin'` only (CHECK): the admin, the support ticket (1 to 64 characters, `[A-Za-z0-9][A-Za-z0-9._#/-]*`) and the reason (1 to 500). **Admin-entered text, possible personal data**: kept here, never in an event or an audit row; never rewritten after insert, except that `reason` is set to NULL, with `redacted_at`, in the statement that closes the request |
| `redacted_at` | When `reason` was redacted: set, with `reason` NULL, on an admin request once it is `cancelled` or `completed`; NULL otherwise (CHECK) |
| `cancelled_by_admin_id` | Set with `cancel_reason = 'admin'` only (CHECK): the admin who cancelled. The admin's cancel note (1 to 500 characters, possible personal data) is validated and never stored; the admin's id and the step-up proof are in the audit row |

State moves, each one conditional update (`WHERE status = <from>`), so two writers racing for a row
cannot both win it: `pending` to `cancelled` (the buyer or an admin), `pending` to `executing` (the job's claim,
before any irreversible step; also a stale `executing` claim older than 15 minutes, taken again),
`executing` to `pending` (a blocker found after the claim), `executing` to `completed`. A claimed
request cannot be cancelled (409 `customers.account-deletion-in-progress`).

## 2. Access paths

| Read or write | Statement shape | Index that serves it |
|---|---|---|
| The account's open request (view, cancel, one-open check) | `market_id, account_id`, status in (`pending`, `executing`) | partial unique `account_deletion_requests_one_open_idx (market_id, account_id) WHERE status IN ('pending','executing')` |
| Insert a request | `INSERT ... ON CONFLICT DO NOTHING` | the same unique index (one open request per account) |
| Executor: due requests | `market_id`, `status = 'pending'`, `scheduled_for <= now`, order by `scheduled_for, id`, limit 25 | partial `account_deletion_requests_market_id_scheduled_for_pending_idx (market_id, scheduled_for, id) WHERE status = 'pending'` |
| Executor: stale claims | `market_id`, `status = 'executing'`, `claimed_at <= now - 15 min`, order by `claimed_at, id` | partial `account_deletion_requests_market_id_claimed_at_executing_idx (market_id, claimed_at, id) WHERE status = 'executing'` |
| Claim, release, cancel, complete | `market_id, id` plus the status condition | primary key |
| Admin: pending list (package 5c) | `market_id`, `status = 'pending'`, keyset after `(scheduled_for, id)`, order by `scheduled_for, id` | the same partial `..._scheduled_for_pending_idx` as the executor's due query |
| Admin: cancel by request id | `market_id, id` | primary key |

There is no index on `(market_id, account_id, requested_at)`: no query reads an account's history.

## 3. CHECKs

| Constraint | Invariant |
|---|---|
| `..._market_id_check`, `..._tenant_id_check` | Shape of the scope columns |
| `..._status_check` | The four states |
| `..._waiting_period_days_check` | 7 to 90 days |
| `..._scheduled_for_check` | `scheduled_for > requested_at` |
| `..._cancel_reason_check` | `customer`, `sign-in` or `admin` |
| `..._requested_by_check`, `..._admin_columns_check` | `customer` or `admin`; a buyer's request has none of the admin columns; an admin request has its admin and ticket, and either its reason (open, `redacted_at` NULL) or no reason and a `redacted_at` (closed: `cancelled` or `completed`) |
| `..._admin_closed_check`, `..._redacted_at_check` | A closed admin request (`cancelled`, `completed`) has `redacted_at` and no reason; `redacted_at >= requested_at` |
| `..._ticket_ref_check`, `..._reason_check` | Ticket shape; a reason, when present, is 1 to 500 characters |
| `..._admin_cancel_check` | `cancel_reason = 'admin'` has `cancelled_by_admin_id`; any other cancel has none |
| `..._closing_columns_check` | Each state has exactly its columns: `pending` none of `claimed_at`, `cancelled_at`, `cancel_reason`, `completed_at`; `executing` a `claimed_at` only; `cancelled` its two cancel columns and no claim; `completed` a claim and `completed_at` |

The closed-once rule (a `cancelled` or `completed` row never changes again) is enforced in code
only: every update names the status it moves from. The one trigger (section 4) guards the admin text columns, not the status.

## 4. Grants

`mondapac_app`: `SELECT`, `INSERT`, and `UPDATE` on the state columns only (`status`, `claimed_at`,
`cancelled_at`, `cancel_reason`, `completed_at`, `cancelled_by_admin_id`, `reason`, `redacted_at`; the last two exist to redact. A column grant cannot limit `reason` to NULL, so a `BEFORE UPDATE` trigger (`customers.account_deletion_requests_guard`) does: `reason` may only go from a value to NULL together with a first `redacted_at`; `ticket_ref`, `requested_by` and `admin_account_id` never change). No `DELETE`; `requested_by`, `admin_account_id` and `ticket_ref` are never updatable. Mirrored in
`apps/api/test/db/expected-privileges.ts`.

## 5. Retention

Rows are kept as the record of an erasure. A buyer's request holds no personal data. An admin's request
holds possible personal data in `reason` only until the request closes (cancelled by the buyer or an
admin, or completed): the same transaction sets `reason` to NULL and `redacted_at`. The ticket
reference stays, and is possible personal data too, so it is entered by pattern (letters, digits and
`. _ # /  -`, no spaces) rather than as free text. A retention period for the rows has not been set
(follow-up in `notes.md`).

## 6. Phase 2 tables (PR 2a): groups, notes, timeline

Migration `20261116060000_customers_groups_notes_timeline/` (down drops the four tables).

- `customer_groups` (PK `id`, unique `(market_id, id)`): `name` (trimmed, 1 to 80, no control
  characters, CHECK), `description` (at most 500), `kind` (`manual` only, CHECK), `archived_at`,
  `created_by_account_id`, `created_at`, `updated_at` (not before created), `version` (>= 1). Unique
  index `customer_groups_name_key` on `(market_id, lower(name))`; index
  `(market_id, archived_at, created_at desc)`. Grants: SELECT, INSERT, UPDATE of name, description,
  archived_at, updated_at and version (no DELETE).
  Migration `20261225169000_customers_rule_groups` adds the kind `rule` with `rule` (jsonb object, at
  most 8,192 bytes, CHECK: present exactly for that kind), UPDATE on `rule`, the insert-only
  history `customer_group_rules` (the rule by group version; SELECT, INSERT) and two read model
  tables that cascade from the directory row (SELECT, INSERT, DELETE): `customer_recent_orders`
  (rank 1 to 20, `ordered_at`) and `customer_order_marks` (`kind` area or category, `key`,
  `last_ordered_at`). Its down migration deletes the groups with conditions.
- `customer_group_members` (PK `(market_id, group_id, account_id)`): FK to the group (RESTRICT) and
  to the directory row (CASCADE, so an erased customer leaves every group). Indexes
  `(market_id, account_id)` (the primary key serves the per-group reads). Grants: SELECT, INSERT,
  DELETE.
- `customer_notes`: FK `(market_id, account_id)` to the directory row (CASCADE). `body_ciphertext` (`v<n>.<base64url>`, 41 to 16,384 characters, CHECK: never
  plain text), author, `created_at`. Index `(market_id, account_id, created_at desc, id desc)` for
  the keyset. Grants: SELECT, INSERT, DELETE.
- `customer_timeline`: FK `(market_id, account_id)` to the directory row (CASCADE). `kind` (a code
  of the pattern the CHECK holds), `ref_type`/`ref_id` (both or neither; order,
  refund, group or note), `actor_account_id`, `detail` (a short code), `source_event_id`, `occurred_at`,
  `recorded_at`. Unique `(market_id, account_id, source_event_id)` (an event once; admin rows have
  none; a full unique, not a partial one, because the Prisma schema cannot declare a partial index
  and NULLs never collide). Index `(market_id, account_id, occurred_at desc, id desc)`. Grants: SELECT, INSERT, DELETE.
- Retention: the rows of an account go with its erasure (`removeAllOf` deletes the directory row,
  the cascades the rest); nothing else deletes them. A page open is written at most once per admin,
  tab and UTC day, which bounds the table's growth from page views.

## 7. `food_preferences` (diet and allergen plan DA5, 19 Dec 2026)

Migration `20261219180000_customers_food_preferences/` (down revokes the grants, then drops the table).

- Columns: `market_id`, `tenant_id`, `account_id` (the buyer account, a plain id with no foreign
  key), `content_ciphertext`, `consent_version`, `consent_source`, `consented_at`, `created_at`,
  `updated_at`. PK `(market_id, account_id)`: one row per buyer and Market. No other index: every
  statement (find, save, remove, the erasure delete) is by the primary key.
- Personal data, health-related: `content_ciphertext` is the canonical JSON of the codes (allergens
  with level `allergy` or `preference`, diets), sealed under the account's subject key (label
  `customers.food-preferences.content`). The database never reads it.
- CHECKs: Market and tenant pattern; ciphertext `v<n>.<base64url>` of 41 to 8,192 characters (never
  plain text); `consent_version` `food-preferences-<n>`; `consent_source` `account` or `assistant`;
  `created_at` and `consented_at` not after `updated_at`. Valid at creation (a new table).
- Grants (`mondapac_app`): SELECT, INSERT, DELETE, and UPDATE of `content_ciphertext`,
  `consent_version`, `consent_source`, `consented_at`, `updated_at` only. Mirrored in
  `apps/api/test/db/expected-privileges.ts`.
- Access paths: a save or a removal takes the account's address-book advisory lock
  (`customers.lock-address-book`) first, then reads by PK and updates or inserts (READ COMMITTED);
  the PK is the backstop. Reads are by PK in a read-only unit.
- Retention: the row exists only while the buyer's consent stands. The buyer's removal (consent
  withdrawn) deletes it at once; the account erasure deletes it in a READ COMMITTED unit under the
  same lock, after the key is destroyed. The audit rows (`customers.food-preferences.saved` and
  `.removed`) are the consent evidence and hold no code of the profile.
- Locking note: a SERIALIZABLE or REPEATABLE READ unit takes its snapshot before it waits for an
  advisory lock, so "lock first" protects only READ COMMITTED units. The erasure therefore deletes
  the buyer's rows in a READ COMMITTED unit of its own before the serializable closing unit.
