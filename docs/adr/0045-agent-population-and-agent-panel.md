# ADR-0045: Agents Module, Agent Population and Agent Portal

**Status:** Accepted — 2026-12-13, on the project owner's decisions of 13 Dec 2026 (review of the
agent hub port from Mondapac Drive, cards Q1 to Q4 answered 10:28Z to 10:29Z, "build" at 10:31Z,
Settings request at 10:32Z, replacement of the November drafts at 10:35Z, lost chargeback after
billing at 11:24Z). It replaces the draft
of the same number in PR #714 (accepted by Ali on 2026-11-06 but never merged); the security rules
of that draft that Hassan cleared are kept (decisions 3 to 7). Reviewed on 2026-12-13 by Ali
(cto), Mohammad (software-architect), Mojtaba (database-designer) and Hassan (security-tester);
their findings are applied below. Needed before the first `agents` code PR.
**Amends:** ADR-0018 decision 3 (a fourth population), decision 4 (the named rule `agent-self`)
and decision 5 (second factor for agents); ADR-0034 decisions 1 and 2 and its per-population
`allowedOrigins` (a third panel app, `apps/agent`, on its own host); ADR-0008 decision 1 (the
layout note added by ADR-0034); ADR-0026 decision 9 and ADR-0042 decision 7 (agent commission and
agent payout values become settings; seller commission and `payments` values stay excluded;
Hassan reviewed, as decision 9 of ADR-0026 requires)
**Extends:** ADR-0003 decision 4, as ADR-0018 decision 3 did
**Relates to:** ADR-0006 (outbox), ADR-0007 (money, tax), ADR-0009 (V2, V3, V4), ADR-0019 (no AI
tools), ADR-0022, ADR-0037, ADR-0049 (super list kit), ADR-0054 (rate-limit classes); data design
`docs/design/data/agents.md`; module notes `docs/modules/agents/notes.md`

## Context
The owner moved the shop-referral agent hub from Mondapac Drive to the marketplace (13 Dec 2026).
Agents (marketers) bring shops (sellers) to the marketplace and earn an admin-set share of those
shops' net sales. Nothing ran in production in Drive, so this is a port of design, not of data.

The review of 13 Dec (checked on main faf2368) found that the port touches platform foundations
that no module can change on its own:

- `POPULATIONS` is `customer | seller | admin` (`packages/shared-kernel/src/actor-context.ts`),
  with CHECK constraints on `identity` accounts, sessions and sign-in records, and invitations
  only of kinds `seller-owner | staff | admin`. ADR-0018 decision 3 names the populations.
- `allowedOrigins` holds one list per population, disjoint by host name (`market-config.ts`), and
  ADR-0034 gives each panel its own host. An agent portal inside `apps/seller` would share the
  seller host and break HF7.
- Stripe connected accounts, transfers and payout-account changes in `payments` are keyed by
  `seller_id` (`prisma/schema/payments.prisma`), so paying an agent needs a payee that is not a
  seller.
- ADR-0026 decision 9 keeps "payment and commission values" out of the settings store, and the
  owner asked for the agent rates and switches in the admin Settings.

An agent is none of the existing populations: not a seller member (an agent works across many
sellers and owns none), not an admin (an agent must never reach admin routes or permissions) and
not a customer.

## Decision
1. **A new module, `agents`** (schema `agents`, tier A: money, sign-in, personal data). It owns
   agents, join codes, rates, referrals, commission lines, statements and the agent conversation.
   It reads other modules only through their facades: `identity` (accounts, invitations, access
   state, the self-referral check `ownAccountTiedToSeller`), `sellers` (a shop exists, its name
   and status; the Market's business-identifier check), `commission-payouts` (decision 8),
   `payments` (payee account and transfers, phase 6) and `settings` (decision 9). No cross-schema
   join, no foreign key out of `agents`. It publishes no AI tools (ADR-0019 R3) and never calls
   Stripe. `commission-payouts` gains a facade of its own for this caller,
   `CommissionPayoutsAgentsFacade` (rule `system`, not over HTTP): `agentLedgerRows(sellerOrderIds)`
   (kinds `commission`, `refund-commission`, `refund-base` and the seller order's dispute debit, with entry id, order line id, source
   id, amount, `baseAmount`, currency and `occurredAt`) and `payoutAnchors(sellerOrderIds)` (at
   most 100, for the release job). The reporting facade stays reporting's alone.
2. **A fourth population, `agent`.** Agent accounts are a separate population with separate
   sign-in under ADR-0018 decision 3: one Market per account, no cross-market agent, email unique
   per Market and per population. `agent` joins `POPULATIONS`, the population CHECKs of
   `identity` accounts, sessions and sign-in records, and the invitation kinds (kind `agent`, the
   only kind with no role). Audit rows keep actor type `USER`; the population tells them apart. An
   agent account needs an email (phone codes are a future item).
3. **Joining: a code from a senior admin plus the emailed link.** There is no open sign-up.
   - An admin holding the protected key `agents.codes.issue` issues a join code for one email,
     with step-up and an optional starting rate. Format `XXXX-XXXX-XXXX` (60 random bits), shown
     once to the issuing admin and never again. Only HMACs of the code and of the email are
     stored, each with the id of the key that made it (keys rotate per Market). Lifetime from the
     Agents settings, never longer than the identity invitation sent with it.
   - Issuing a code asks `identity` to send an invitation of kind `agent` to that email. Joining
     needs **both** the link token and the code: the join finds the code row through the
     invitation, compares the code HMAC in constant time and counts a wrong code on that row; the
     link token is not used up until the code matches. Neither a mailbox compromise nor the
     issuing admin alone can take the account (Hassan, 6 Nov). Revoking a code revokes its
     invitation; re-sending needs `agents.codes.issue`.
   - The join route is anonymous, on the `anonymous-identity` rate-limit class and per code; the
     code row is reserved with a row lock for 10 minutes for one account while `identity` opens it,
     then redeemed; a code is dead after 5 wrong attempts. Every refusal answers the same
     `agents.code-rejected`. An interrupted join is finished by that account only
     (`POST /agents/me/redeem`, checked against the reserved account and the email HMAC); an agent
     account with no `agents` row may call that route and nothing else.
   - The join step collects the name, the password and the Market's business identifier
     (decision 8), and enrols the second factor; it opens no session. Issue and join are audited
     with the issuing admin's id.
4. **Second factor is mandatory for agents.** No agent session exists without the second factor
   (authenticator app), as for admins; an agent receives money. Changing the payout account or
   opening the Stripe update link also spends a fresh step-up. Resetting an agent's second factor
   needs `identity.agent-account.reset-second-factor` (platform scope, protected) with step-up;
   a reset never opens a session.
5. **Sessions and access state.** Agent sessions follow the admin policy (idle 30 minutes,
   absolute 12 hours, Market config `identity.sessions.agent`), cookie
   `__Host-session-agent-<MARKET>`, `SameSite=Strict`, no "keep me signed in". The agent's
   access state (`active`, `suspended`) is owned by `identity` in a table of its own modelled on
   `seller_access` (ADR-0022); `agents` asks `identity` to change it and keeps no copy. Sign-in
   and every request read committed state, never an event (ADR-0018 decision 3). Suspending
   revokes the agent's sessions in the same unit.
6. **Authorisation: no new scope.** Permission scopes stay `platform | seller`
   (`platform/authz/permission.ts`). Admin keys of this module are platform scope:
   `agents.agent.view|manage`, `agents.agent.reveal-identifier` (protected, rate-limited,
   audited), `agents.rate.set`, `agents.referral.manage`, `agents.statement.settle` (approve),
   `agents.statement.mark-paid` (protected), `agents.conversation.reply`, and
   `agents.codes.issue` (protected). The approver of a statement may not also mark it paid, and
   mark-paid is refused while a transfer instruction exists for it. Agent routes use the named
   non-permission rule `agent-self`: the actor is an active agent and the resource is its own.
   `AuthorisationCheck` denies every permission-keyed rule to an `agent` actor and `agent-self`
   denies every other population; start-up fails if an agent route declares a permission rule.
   The role-grant reader's `SCOPES` set is not widened (agents hold no keys). A contract test
   calls every agent route with admin, seller and customer sessions, and every admin and seller
   route with an agent session: all refused. Agent responses list allowed fields only (no
   account id of an admin, no `*_by` field), checked by a contract test.
7. **A third panel app, `apps/agent`, on its own host.** A thin Next.js app on the ADR-0034
   pattern: own host (`agent.localhost:3004` locally, `agent.<market host>` elsewhere),
   `__Host-` cookies without `Domain`, the panel server as BFF relaying an allowlist of `agent`
   routes only, a strict nonce-based CSP, its own ADR-0037 `keyId` (`agent`), `pnpm dev:agent`,
   the same deployment gates. API routes for agents are `@RoutePopulation('agent')`; the API keeps
   a fourth `allowedOrigins` list `agent`, disjoint by host name from the other three, and unsafe
   agent requests require `Origin` and `Sec-Fetch-Site: same-origin`. `pnpm boundaries` and the
   panel boundary script gain `apps/agent`. Conversation text is rendered as plain text only.
8. **Money and tax rules (owner decisions of 13 Dec 2026).**
   - *Net sales* = goods after refunds, excluding GST and shipping = `baseAmount` of the ledger's
     `commission`, `refund-commission` and `refund-base` rows. When the platform bears a refund,
     `commission-payouts` today posts nothing; it gains an information-only row kind
     `refund-base` (amount 0, with the refunded base), posted with cause `refund`, so the ledger
     stays the one source of net sales and the existing event fires (PR C0, before C1). Seller
     payouts do not change.
   - *Q1 cap:* a sale line is `min(round-half-away-from-zero(base × rateBps / 10000),
     platform commission of that ledger row)`.
   - *Refunds:* a refund takes back `earnedBefore − earnedAfter`, where `earnedAfter` is the sale
     formula applied to the base still unrefunded, `max(0, sale base − Σ refund bases)` (a refund
     row's base is informational and rounded on its own, so the sum may exceed the sale base and is
     clamped), and the commission in proportion; a full refund leaves zero. Monthly net sales per
     sale line are clamped at zero the same way. A refund line uses the sale line's agent, referral and rate, even after
     the shop was reassigned, and the sale line is locked while it is written.
   - *Q2 release gate:* a line accrues at the sale but becomes billable only once the seller
     order's payout is released (its anchor's `eligibleAt` has passed, no hold, no lost dispute).
     A refund line is billable when recorded if its sale line is; otherwise both wait.
   - *Lost chargeback after billing (owner decision, 13 Dec 2026 11:24Z):* when a seller order
     whose line was already billed later loses a chargeback (`disputeLost`), the line is taken
     back in full as a refund line in the agent's next statement; a negative balance carries
     forward under the settings rules. C1 records it as a `chargeback` line keyed by the dispute
     debit's ledger entry, once `payoutAnchors` reports `disputeLost`.
   - *Q3 tax:* only agents with the Market's business identifier (AU: ABN), checked with the
     identifier schemes `sellers` already uses for its Market config `businessIdentifier`. Whether
     an agent's commission carries GST, and the recipient-created tax invoice (AU: RCTI), are
     per-Market tax configuration, worked out at month close from the agent's registration
     snapshot. Real payouts stay off until the tax adviser has answered (super for individual
     contractors is on the list).
   - *Q4 privacy:* an agent sees, per referred shop, only the monthly net sales (month of the
     sale in the Market zone) and its own commission: no order, customer or line. The seller terms
     state that the shop came through an agent.
   - Rates are V2 records (effective-dated, no overlap); a rate change never rewrites a past line;
     lines are V4; statements are V3, one per agent, month and currency. Integer minor units with
     ISO 4217 currency; tested on AU and ZZ.
9. **Every tunable lives in the admin Settings (owner request, 13 Dec 2026 10:32Z).** The
   module's switches and numbers are admin-editable Market settings in the `settings` store under
   the ADR-0026 rules (expected version, insert-only history, audit, safe value), on one page,
   Settings › Marketing › Agents (`/settings/agents`). Each setting has its own view and manage
   keys (ADR-0042 decision 2). This amends ADR-0026 decision 9 and ADR-0042 decision 7 for these
   agent values only. The list is in the data design, section 6. Market config keeps only hard
   bounds the admin can never exceed. The module is **off by default**; automatic payout and
   manual payout are separate switches, both **off** until the tax adviser has answered. Approval
   before payment is a fixed rule, not a setting, until the phase 6 security review. If the store
   cannot be read, `agents` uses the safe values (module off, payouts off). The switches and every
   money value are protected keys with in-place TOTP step-up. A changed default rate applies only
   to agents created afterwards; a changed maximum rate is checked on the next rate change.
10. **Payout through Stripe Connect, after a payee generalisation.** Each agent onboards a Stripe
    Express recipient account through `payments`; an approved statement is paid by a transfer
    through the `payments` and `commission-payouts` facades. `payments` first generalises
    `connected_accounts`, `transfer_executions` and `payout_account_changes` from `seller_id` to a
    payee (kind and id), keeping the transfer cap, the wait after a bank-account change and the
    unique instruction key (phase 6, Hassan, Mojtaba and Ali review). Manual mark-paid is an admin
    fallback only: its own switch, protected key, step-up, payment reference required, audited.

## Consequences
- `identity` gains a population value, an invitation kind, an agent access-state table, a session
  variant and a permission key; each is a migration and use-case change that Hassan reviews.
- Every population-keyed list (relay allowlists, `allowedOrigins`, session reads, rate limits,
  cookie names) gets an `agent` entry; a missing entry fails closed.
- `commission-payouts` gains the `refund-base` row kind and the agents facade (PR C0).
- One more host per Market; the wildcard certificate of ADR-0034 covers it.
- `payments` changes the key of three money tables (phase 6), the largest technical risk (Ali).
- The `settings` module gains the agent settings and their keys; the Marketing group of the
  settings hub gains its second page.
- The work is split in seven phases (module notes, section Phases).

## Alternatives considered
- **Agent pages inside `apps/seller`.** Rejected: one host would let an XSS in one portal read the
  other's session context (ADR-0034 decision 2); Hassan asked for a separate host.
- **Agents as admin accounts with a narrow role, or as seller members.** Rejected for the reasons
  in the Context.
- **A new `agent` permission scope.** Rejected: agents hold no keys; `agent-self` is enough and
  keeps the role editor and the role-grant reader unchanged.
- **Net sales from order events (`seller-order-delivered`, `refund-succeeded`).** Rejected: those
  events carry ids only, and the ledger already holds the commission base per row.
- **Settings in `config/markets/` only.** Rejected by the owner: switching the module or changing
  a rate must not need a release.
- **Second factor only for payout changes (Drive).** Rejected: an agent account receives money.
