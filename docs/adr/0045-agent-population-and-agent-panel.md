# ADR-0045: Agents Module, Agent Population and Agent Portal

**Status:** Accepted — 2026-12-13, on the project owner's decisions of 13 Dec 2026 (review of the
agent hub port from Mondapac Drive, cards Q1 to Q4 answered 10:28Z to 10:29Z, "build" at 10:31Z,
Settings request at 10:32Z). It replaces the draft of the same number in PR #714 (accepted by Ali
on 2026-11-06 but never merged); the security rules of that draft that Hassan cleared are kept
(decisions 3, 4, 6 and 7). Needed before the first `agents` code PR. Reviewers: Ali (cto),
Mohammad (software-architect), Mojtaba (database-designer), Hassan (security-tester).
**Amends:** ADR-0018 decision 3 (a fourth population), decision 4 (the named rule `agent-self`)
and decision 5 (second factor for agents); ADR-0034 decisions 1 and 2 and its per-population
`allowedOrigins` (a third panel app, `apps/agent`, on its own host); ADR-0008 decision 1 (the
layout note added by ADR-0034)
**Extends:** ADR-0003 decision 4, as ADR-0018 decision 3 did
**Relates to:** ADR-0006 (outbox), ADR-0007 (money, GST), ADR-0009 (V2, V3, V4), ADR-0019 (no AI
tools), ADR-0022, ADR-0026 and ADR-0042 (admin-editable Market settings), ADR-0037, ADR-0049 (super
list kit); data design `docs/design/data/agents.md`; module notes `docs/modules/agents/notes.md`

## Context
The owner moved the shop-referral agent hub from Mondapac Drive to the marketplace (13 Dec 2026).
Agents (marketers) bring shops (sellers) to the marketplace and earn an admin-set share of those
shops' net sales. Nothing ran in production in Drive, so this is a port of design, not of data.

The review of 13 Dec (checked on main faf2368) found that the port touches three platform
foundations that no module can change on its own:

- `POPULATIONS` is `customer | seller | admin` (`packages/shared-kernel/src/actor-context.ts`),
  with CHECK constraints on `identity` accounts, sessions and sign-in records. ADR-0018 decision 3
  names the populations, so a module cannot add one.
- `allowedOrigins` holds one list per population, disjoint by host name (`market-config.ts`), and
  ADR-0034 gives each panel its own host. An agent portal inside `apps/seller` would share the
  seller host and break HF7.
- Stripe connected accounts and transfers in `payments` are keyed by `seller_id`
  (`prisma/schema/payments.prisma`), so paying an agent needs a payee that is not a seller.

An agent is none of the existing populations: not a seller member (an agent works across many
sellers and owns none), not an admin (an agent must never reach admin routes or permissions) and
not a customer.

## Decision
1. **A new module, `agents`** (schema `agents`, tier A: money, sign-in, personal data). It owns
   agents, join codes, rates, referrals, commission lines, statements and the agent conversation.
   It reads other modules only through their facades: `identity` (accounts, invitations, the
   self-referral check `ownAccountTiedToSeller`), `sellers` (a shop exists, its name and status),
   `commission-payouts` (the ledger rows and the seller order's payout anchor), `payments` (the
   payee account and transfers, phase 6) and `settings` (decision 9). No cross-schema join, no
   foreign key out of `agents`. It publishes no AI tools (ADR-0019 R3) and never calls Stripe.
2. **A fourth population, `agent`.** Agent accounts are a separate population with separate
   sign-in under ADR-0018 decision 3: one Market per account, no cross-market agent, email unique
   per Market and per population. `agent` joins `POPULATIONS` and the CHECKs on `identity`
   accounts, sessions and sign-in records; the migration adds each new CHECK `NOT VALID` and
   validates it in a second statement (Mojtaba). The audit actor type is `AGENT`. An agent
   account needs an email (phone-only codes are a future item).
3. **Joining: a code from a senior admin plus the emailed link.** There is no open sign-up.
   - An admin holding the protected key `agents.codes.issue` issues a join code for one email,
     with an optional starting rate. Format `XXXX-XXXX-XXXX` (60 random bits), shown once to the
     issuing admin and never again; only HMACs of the code and of the email are stored. Lifetime
     from the Agents settings (default and maximum, decision 9).
   - Issuing a code also asks `identity` to send an invitation link to that email (the existing
     one-time mechanism). Joining needs **both** the link token and the code, so neither a mailbox
     compromise nor the issuing admin alone can take the account (Hassan, 6 Nov).
   - The join route is anonymous and rate-limited per origin and per code; the code is reserved
     with a database row lock while `identity` opens the account, then redeemed; a code fails
     after 5 wrong attempts. Every refusal answers the same `agents.code-rejected`. An
     interrupted join is finished by the agent (`POST /agents/me/redeem`).
   - The join step collects the name, the password, the ABN (decision 8) and enrols the second
     factor, and opens no session. Issue and join are audited with the issuing admin's id.
4. **Second factor is mandatory for agents.** No agent session exists without the second factor
   (authenticator app), as for admins; an agent receives money. Changing the payout account or
   opening the Stripe update link also spends a fresh step-up. Resetting an agent's second factor
   needs `identity.agent-account.reset-second-factor` (platform scope, protected) with step-up;
   a reset never opens a session.
5. **Sessions and access state.** Agent sessions follow the admin policy (idle 30 minutes,
   absolute 12 hours, Market config `identity.sessions.agent`), cookie
   `__Host-session-agent-<MARKET>`, `SameSite=Strict`, no "keep me signed in". The agent's
   access state (`active`, `suspended`) is owned by `identity` with the account, as the seller's
   is (ADR-0022); `agents` asks `identity` to change it and keeps no copy. Sign-in and every
   request read committed state, never an event (ADR-0018 decision 3). Suspending revokes the
   agent's sessions in the same unit.
6. **Authorisation: no new scope.** Permission scopes stay `platform | seller`
   (`platform/authz/permission.ts`). Admin keys of this module are platform scope
   (`agents.agent.view|manage`, `agents.rate.set`, `agents.referral.manage`,
   `agents.statement.settle`, `agents.conversation.reply`; `agents.codes.issue` protected). Agent
   routes use the named non-permission rule `agent-self`: the actor is an active agent and the
   resource is its own. `AuthorisationCheck` denies every permission-keyed rule to an `agent`
   actor and `agent-self` denies every other population; start-up fails if an agent route declares
   a permission rule. The role-grant reader's hard-coded `SCOPES` set is not widened (the Drive
   lesson: agents hold no keys at all). A contract test calls every agent route with admin, seller
   and customer sessions, and every admin and seller route with an agent session: all refused.
7. **A third panel app, `apps/agent`, on its own host.** A thin Next.js app on the ADR-0034
   pattern: own host (`agent.localhost:3004` locally, `agent.<market host>` elsewhere),
   `__Host-` cookies without `Domain`, the panel server as BFF relaying an allowlist of `agent`
   routes only, a strict nonce-based CSP, its own ADR-0037 `keyId` (`agent`), `pnpm dev:agent`,
   the same deployment gates. API routes for agents are `@RoutePopulation('agent')`; the API keeps
   a fourth `allowedOrigins` list `agent`, disjoint by host name from the other three, and unsafe
   agent requests require `Origin` and `Sec-Fetch-Site: same-origin`. `pnpm boundaries` and the
   panel boundary script gain `apps/agent`. Conversation text is rendered as plain text only.
8. **Money rules (owner decisions of 13 Dec 2026).**
   - *Net sales* = goods after refunds, excluding GST and shipping = the `baseAmount` of the
     ledger's `commission` and `refund-commission` rows, read through a `commission-payouts`
     facade (system rule). The agent share is a different number from the seller's commission but
     uses the same base, so the two never disagree.
   - *Q1 cap:* one commission line never exceeds the platform commission of the ledger row it
     comes from: `min(round-half-away-from-zero(base × rateBps / 10000), commission amount)`.
   - *Q2 release gate:* a line accrues at the sale but becomes billable only once the seller
     order's payout is released (its anchor's `eligibleAt` has passed, no hold, no lost dispute).
     A held or disputed seller order never becomes billable while it stays so. A refund takes back
     exactly what the sale earned (pro rata for a part refund, never more than earned).
   - *Q3 tax:* only agents with an ABN; GST-registered agents see GST on their statement and the
     platform issues an RCTI. Real payouts stay off until the tax adviser has answered (super for
     individual contractors among the questions).
   - *Q4 privacy:* an agent sees, per referred shop, only the monthly net sales and its own
     commission: no order, customer or line. The seller terms state that the shop came through an
     agent.
   - Rates are V2 records (effective-dated, no overlap); a rate change never rewrites a past line;
     lines are V4; statements are V3. Integer minor units with ISO 4217 currency; tested on AU and
     ZZ.
9. **Every tunable lives in the admin Settings (owner request, 13 Dec 2026 10:32Z).** The
   module's switches and numbers are admin-editable Market settings in the `settings` store
   (ADR-0042 decision 4; ADR-0026 rules: expected version, insert-only history, audit, safe
   value), on one page, Settings › Marketing › Agents (`/settings/agents`). The list is in the data
   design, section 6. Market config (`config/markets/`) keeps only hard bounds the admin can
   never exceed. The module is **off by default**, and automatic payout is a separate switch that
   is **off** until the tax adviser has answered. If the store cannot be read, `agents` uses the
   safe values (module off, payout off, approval required). Edits of the switches and of the
   money settings are protected keys with in-place TOTP step-up. A changed default rate applies
   only to agents created afterwards; a changed maximum rate is checked on the next rate change.
10. **Payout through Stripe Connect, after a payee generalisation.** Each agent onboards a Stripe
    Express recipient account through `payments`; an approved statement is paid by a transfer
    through the `payments` and `commission-payouts` facades. `payments` first generalises its
    connected-account and transfer tables from `seller_id` to a payee (kind + id), keeping the
    transfer cap, the wait after a bank-account change and the unique instruction key (phase 6,
    Hassan, Mojtaba and Ali review). Manual "mark paid" stays only as an admin fallback: protected
    key, step-up, payment reference required, audited.

## Consequences
- `identity` gains a population value, an invitation purpose with a code, a session variant and a
  permission key; each is a migration and use-case change that Hassan reviews before merge.
- Every population-keyed list (relay allowlists, `allowedOrigins`, session reads, audit actor
  types, rate limits, cookie names) gets an `agent` entry; a missing entry fails closed.
- One more host per Market; the wildcard certificate of ADR-0034 covers it.
- `payments` changes the key of two money tables (phase 6), the largest technical risk (Ali).
- The `settings` module gains one group of agent settings and their keys; the Marketing group of
  the settings hub gains its second page.
- The work is split in seven phases with about twelve PRs (module notes, section Phases).

## Alternatives considered
- **Agent pages inside `apps/seller`.** Rejected: one host would let an XSS in one portal read the
  other's session context (ADR-0034 decision 2); Hassan asked for a separate host.
- **Agents as admin accounts with a narrow role, or as seller members.** Rejected for the reasons
  in the Context.
- **A new `agent` permission scope.** Rejected: agents hold no keys; `agent-self` is enough and
  keeps the role editor and the role-grant reader unchanged.
- **Net sales from order events (`seller-order-delivered`, `refund-succeeded`).** Rejected: the
  ledger already holds the commission base per row, so the agent and the seller commission use
  one number.
- **Settings in `config/markets/` only.** Rejected by the owner: switching the module or changing
  a rate must not need a release.
- **Second factor only for payout changes (Drive).** Rejected: an agent account receives money.
