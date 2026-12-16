# agents: the agent (marketer) hub

Speed mode (CLAUDE.md): no G1/G2 document; this note, ADR-0045 and the data design
`docs/design/data/agents.md` are the phase 0 documents. Source: the owner's spec ported from
Mondapac Drive (13 Dec 2026) and the review of the same day (cards Q1 to Q4). The owner said
«ساخت» on 13 Dec 2026 10:31Z. This replaces the unmerged November drafts (PRs #714, #715, #717:
brief, design, data, ux of 6 Nov 2026); the owner chose on 13 Dec 10:35Z to replace them with this
phase 0 rather than merge and amend them.

## What the module does

Agents (marketers) bring shops (sellers) to the marketplace and earn an admin-set share of those
shops' net sales.

- **Actors.** Senior admin: issues join codes (`agents.codes.issue`, protected). Admin: views,
  suspends and reinstates agents, sets rates, manages referrals, approves statements, marks one
  paid as a fallback (another admin than the approver), answers the conversation
  (`agents.agent.view|manage`, `agents.agent.reveal-identifier`, `agents.rate.set`,
  `agents.referral.manage`, `agents.statement.settle`, `agents.statement.mark-paid`,
  `agents.conversation.reply`; all audited).
  Agent: own portal on its own host under the rule `agent-self` (no permission keys).
- **Joining.** A code for one email (and the identity invitation link sent with it); the agent
  needs both, sets name, password and the Market's business identifier (AU: ABN), and enrols the
  second factor (ADR-0045 decision 3).
- **Rates.** Basis points, effective-dated (V2), never rewriting past lines. New agents get the
  default rate of the Agents settings unless the code carries one; no rate above the settings
  maximum.
- **Referrals.** Set by an admin only: one shop to one agent from `startsAt` (backdate limited by
  the settings); a shop has at most one agent at any instant; a reassignment ends one and starts
  the next at the same instant; an agent can never be referred to a shop it is a member of.
- **Commission.** One line per `commission`, `refund-commission` or `refund-base` ledger row of a
  referred shop: the share of the row's `baseAmount` at the rate in force at the sale, capped at
  that row's platform commission (Q1). Lines become billable only when the seller order's payout
  is released (Q2). A refund takes back exactly what it undoes of the sale (a full refund leaves
  zero), even when the platform bears the refund. A chargeback lost after billing is taken back in
  full as a refund line in the next statement (owner decision, 13 Dec 2026 11:24Z).
- **Statements.** The month (Market zone) closes on the settings day: each agent's billable,
  unbilled lines form one statement per currency, with tax (AU: GST) worked out at close; none when the total is under the settings
  minimum or not above zero (the lines carry forward; admins are alerted after the settings number
  of months negative). Admin approves; payout by Stripe transfer (phase 6, switch off until the tax
  adviser answers) or manual mark-paid with a reference as fallback (its own switch, also off).
- **What an agent sees (Q4).** Per referred shop: name, status, monthly net sales and own
  commission. No order, customer or line. Its statements and the conversation.
- **Conversation.** Threads per agent, general or about one referred shop; plain text up to 4000
  characters, not edited; unread counts per side; issue flags open, acknowledged, resolved (only
  admins acknowledge and resolve). Clients poll `messages?after=<id>`. Admin account ids never
  reach an agent.

## Owner decisions (13 Dec 2026, binding)

- Net sales = goods after refunds, excluding GST and shipping (= ledger `baseAmount`).
- Payout automatic via Stripe Connect (Express recipient), manual mark-paid only as admin fallback
  with TOTP step-up, a reference and an audit row.
- Q1: an agent line never exceeds the platform commission of its ledger row.
- Q2: billable only after the seller order's payout release; held or disputed orders never
  become billable while they stay so.
- Q3: only agents with the Market's business identifier (AU: ABN); tax-registered agents get tax
  on the statement and a recipient-created tax invoice (AU: GST, RCTI), as per-Market tax
  configuration; real payouts wait for the tax adviser (super for individual contractors is on
  the adviser's list).
- Q4: monthly totals only; the seller terms state that the shop came through an agent.
- Settings (10:32Z): the module switch, the rates and every other tunable are on the admin page
  Settings › Marketing › Agents, stored in the `settings` store; module and automatic payout both
  off by default; manual payout is a third switch, also off. The list is in the data design,
  section 6.

## Security checklist (Hassan; every PR of its area)

- Join route anonymous (`anonymous-identity` class) and per code, one answer
  `agents.code-rejected`; the row found through the invitation, code compared in constant time,
  reserved by a row lock for one account, dead after 5 wrong attempts; codes and emails stored as
  HMACs with a key id; redeem only by the reserved account.
- Business identifier sealed, shown masked, revealed only with an audited, rate-limited key.
- Second factor mandatory for agents; step-up for payout-account changes and the Stripe update
  link; TOTP step-up for protected settings, manual mark-paid and code issue.
- Conversation: per-account write limit (PostgreSQL class `agent-conversation-write`), plain-text
  rendering, foreign keys inside the schema, no
  admin account ids to agents. Strict nonce-based CSP in `apps/agent`.
- Contract test: agent routes refuse other populations, and other routes refuse agents.
- No AI tools on agent routes; no Stripe SDK in `agents`.

## Phases (one short thread per phase; the next starts after the merge)

| Phase | PRs | Reviewers |
|---|---|---|
| 0 | ADR-0045, data design, these notes, future-register rows (docs only) | Ali (cto), Mohammad (architect), Mojtaba (DB), Hassan (security) |
| 1 | A1 `agent` population (shared kernel, identity, CHECK migrations, cookie, origins, route population) → A2 `apps/agent` thin app, BFF, sign-in | Hassan, Mojtaba, Ali; A2 Hassan, Reza (UI/UX) |
| 2 | B1 module skeleton, Agents settings API (switch first), codes and join → B2 agents, rates, referrals | Hassan; Mojtaba |
| 3 | C0 `commission-payouts`: `refund-base` rows and the agents facade → C1 lines from the ledger with the Q1 cap and the Q2 release gate → C2 month close, statements with tax, approve, manual fallback (switch off) | Hassan, Mojtaba, Ali |
| 4 | D1 admin screens (agents and statements as super lists, Settings › Marketing › Agents page) ∥ D2 conversation and flags | Reza (UI/UX), Sajad (QA) |
| 5 | E agent portal, seller-terms line | Reza, Hassan (CSP) |
| 6 | F1 payee generalisation in `payments` (three tables) → F2 statement payout transfer and the recipient-created tax invoice | Hassan, Mojtaba, Ali |

Then the combined QA (Sajad) and QC (Bagher) review. Identity, authorisation, money and raw SQL
PRs are built with Opus. Every test on AU and ZZ.

## Built

- Phase 1 A1 (`agent` population): `POPULATIONS` gains `agent`; `identity` CHECKs on accounts,
  sessions and sign-in records, invitation kind `agent` (no role, no seller), table
  `identity.agent_access` (migrations 20261213130000 NOT VALID and 20261213130100 VALIDATE); rule
  `agent-self` in the gate and `AccountAuthorisationCheck` (an agent is refused `permissions` and
  `own-resources`, every other population `agent-self`); agent sessions need `agent_access`
  `active`; cookie `__Host-session-agent-<MARKET>` `SameSite=Strict`; unsafe agent requests need
  `Origin` and `Sec-Fetch-Site`; Market config `allowedOrigins.agent` (required, disjoint by host),
  `identity.sessions.agent` (admin bounds) and the agent link pages (all four or none, own host).
  The pending-invitation key is per population: `invitations_market_id_email_pending_platform_key`
  is narrowed to `kind = 'admin'`, and `invitations_market_id_email_agent_pending_key` holds one
  pending agent invitation per Market and address. No agent route, sign-in, mail or invitation use
  case yet: A2 and B1.
- Phase 1 A2a (agent sign-in in the API): `identity/agent` routes `sign-in`, `second-factor`
  (anonymous), `sign-out` and `session` (`agent-self`), on the admin sequence (`SignInFlow`
  with the factor step for `admin | agent`). A correct password never opens a session; an agent
  with no active factor answers `second-factor.not-enrolled` and nothing is mailed; the code step
  opens a session only for an active account whose `agent_access` is `active`
  (`agent-access.suspended` otherwise) and audits `identity.agent-session.opened`. The session
  answer lists allowed fields only (no role, no keys). Market config: `sessions.agent` needs the
  challenge policy, the second-factor counter and the agent sign-in page. Start-up check: an
  `agent` controller injects only `agent-self` or `anonymous` use cases, and no other controller
  injects an `agent-self` one. HTTP test `test/agent-sign-in.e2e.spec.ts` (AU and ZZ), including
  agent sessions refused on admin routes and the other way round.
- Phase 1 A2b (`apps/agent`, the agent portal): a thin Next.js app on the ADR-0034 pattern
  (`server.mjs`, `proxy.ts`, next-intl, `@mondapac/ui`), `pnpm dev:agent` on
  `agent.localhost:3004`. Its relay (`src/server/bff.ts`) is narrower than the panels': exactly
  four routes as fixed strings (`GET identity/agent/session`, `POST identity/agent/sign-in`,
  `second-factor`, `sign-out`), everything else 404 without reaching the API; no query string
  crosses; only the `__Host-session-agent-` cookie crosses, both ways; unsafe requests need
  `Origin` equal to the host and `Sec-Fetch-Site: same-origin`; body cap 8 KB. The server-side
  session read uses the same allowlist. Strict nonce CSP (also `frame-src`, `worker-src` none),
  `X-Frame-Options: DENY`, CORP same-origin. Its ADR-0037 keyId must be `agent` or `panel-agent`
  (optionally `-<suffix>`); start-up refuses another panel's key. Pages: sign-in (password, then
  code or backup code; no enrolment, no reset, no "keep me signed in"; help is the support
  address), a minimal signed-in shell (name, theme, sign-out, an empty home saying the portal is
  coming) and `/session-ended`. The dev script now lists the agent origin and points the agent
  link pages at it; `pnpm boundaries`, lint shards and the panel ESLint rules include `apps/agent`.
- Phase 2 B1, settings part: the thirteen Agents settings in the `settings` store with
  `GET`/`PUT settings/admin/agents` (keys `settings.agents.view|manage`, both protected; every save
  spends the two-step code `settings.agents.change`), read by `agents` through
  `SettingsFacade.agentsSettings` (safe values on any failure: module off). Details and the two
  small departures from the data design (one key pair for the page; the minimum amount as minor
  units per currency) in `docs/modules/settings/notes.md`, section Agents. The screen is phase 4 D1.
- Phase 2 B1, identity part (domain and persistence; no route yet): the invitation kind `agent`
  joins the domain (`ALL_INVITATION_KINDS`; `roleId` null for, and only for, an agent invitation;
  no seller); an agent invitation records `identity.invitation-issued|accepted|revoked.v2`, the
  other kinds keep `v1`. The repository restores agent rows, but `findById`, `findByTokenHash` and
  `findPendingFor` never return one (`findPendingFor` with no seller reads `kind = 'admin'`): the
  agent paths read through `findAgentInvitation`, `findAgentInvitationByTokenHash` and
  `findPendingAgentInvitationFor`. The paths of the other kinds read the role with `invitedRole`
  and the `v1` kind with `v1InvitationKind`, which throw on an agent invitation. An agent account
  records `v2` of the six account events (population open to `agent`); customer, seller and admin
  accounts keep `v1`. `Account.acceptInvitation` creates a verified, active agent account.
  `AgentAccessWriter.grant` reads the stored account in the same unit and throws unless it is an
  agent account. Market config `invitations.lifetimeMinutes.agent` (at most 7 days; AU 7 days,
  ZZ 5); the purge of never-dispatched invitations covers agent invitations too. Agent invitation
  issue, revoke, acceptance and their mail (on `v2`) come with the agents module (B1, part 3).
- Phase 2 B1, part 3a (join codes): schema `agents` with `agents.join_codes` (migration
  `20261216100000_agents_join_codes`): the code and the email are stored only as HMAC-SHA256
  under the key ring `AGENTS_HMAC_KEY_K1..K3` + `AGENTS_HMAC_CURRENT_VERSION` (purpose and Market
  id bound in the input; `hmac_key_id` per row; a lookup tries every key that is set). One open
  code per email (partial unique key on `closed_at IS NULL`); a trigger keeps the content and a
  closed, redeemed or revoked code from changing and the attempt count from going down; column
  grants, no DELETE. Permission `agents.codes.issue` (platform, protected) and step-up
  `agents.join-code.issue`. `POST agents/admin/join-codes` (body `email`, `startingRateBps`,
  `expiresInHours`; refused while the module switch is off) answers the code `XXXX-XXXX-XXXX`
  (Crockford letters, 60 random bits) once; `POST agents/admin/join-codes/:codeId/revoke` revokes
  the code and its invitation (allowed while the module is off, no step-up). Units do not nest:
  the code row is stored first in agents' unit, then identity's `AgentInvitationsFacade` issues
  the agent invitation in its own unit; on a refusal or an error the code is closed
  (`agents.join-code.closed`, cause `invitation-refused`). An expired or dead code of the email
  is closed when a new one is issued. The code never outlives the Market's agent invitation
  lifetime. identity: `IssueAgentInvitation`, `RevokeAgentInvitation`,
  `AgentInvitationLifetime` (rule `permissions [agents.codes.issue]`, admin only, no acting-as),
  audits `identity.agent-invitation.issued|revoked`, and the agent invitation mail on
  `identity.invitation-issued.v2` (subscriber `identity.agent-invitation-mail`, text approved by
  the owner 16 Dec 2026) to the agent portal's acceptance page. Departure from the data design:
  the `agents` table and the agents outbox come with part 3b, where they are first written.
  Reviews (Hassan, Mojtaba; PR #1887): a closed code is final in the trigger too (no redemption,
  revocation, attempt or new reservation; only its reservation may be cleared); a revoke that
  lands while identity issues the invitation revokes that invitation and answers
  `agents.code-closed`; a failed close or identity revoke is logged by class name only. The
  key `agents.codes.issue` is checked by the gate before agents' unit and re-read by identity
  in its unit before any invitation exists (identity's `AuthorisationCheck` opens its own unit,
  and units do not nest), as memberships and settings do. Owed to 3b (Mojtaba): decide a
  `redeemed_account_id = reserved_account_id` CHECK and a `failed_attempts < 5 OR closed_at`
  CHECK in 3b's migration (increment and close in one UPDATE); look a code up by its HMAC under
  every live key. A future admin list of codes is a super list and needs an index on
  `(market_id, issued_at DESC, code_id)`.
- Phase 2 B1, part 3b (the join): migration `20261216130000_agents_join` adds `agents.agents`
  (one row per account and per join code in a Market, FK to the code; the business identifier
  sealed under the agent account's subject key, label `agents.agent.identifier`, a clear scheme
  column and an HMAC under the agents key ring for duplicate checks; all four null exactly when
  erased; column grants, no DELETE), `agents.outbox` (type `agents.*`) and the event
  `agents.agent-joined.v1` (ids only: account and code). Mojtaba's two CHECKs of PR #1887 are in:
  `redeemed_account_id = reserved_account_id`, and `failed_attempts < 5 OR closed_at IS NOT NULL`
  (one UPDATE counts a wrong code and closes the row at the fifth). Routes on the agent host
  (population `agent`, agent `Origin` and `Sec-Fetch-Site`, closed JSON body, `no-store`):
  `POST agents/join/start` and `POST agents/join/complete` (anonymous, class
  `anonymous-identity`) and `POST agents/me/redeem` (`agent-self`, session and CSRF). Units do
  not nest, so the completion runs four steps: identity finds the agent invitation of the token;
  agents locks the code row of that invitation `FOR UPDATE`, checks the code (constant time,
  under the row's own key version) and reserves the row for a new account id for 10 minutes;
  identity's `AgentJoinFacade.accept` opens the agent account with that id (verified, active
  second factor, active `agent_access`, invitation accepted; an id already used is refused), and
  a refusal clears the reservation; agents locks again, redeems, writes the agents row, the event
  and audit `agents.agent.joined` (path `join`). If that last step fails the answer is
  `agentReady: false` and the signed-in agent finishes with the redeem (the open row reserved for
  its account, its email HMAC checked; path `redeem`). Every cause about the link or the code
  answers `agents.code-rejected` (400), also while the module is off; the redeem answers
  `agents.disabled` then. A wrong code is counted in a unit that commits (a refusal is never an
  `err` of that unit); the fifth closes the row and audits `agents.join-code.dead`. The code row
  is found by the invitation of the link, so the code's HMAC is compared under that row's key
  version only (a key that is no longer set refuses). The Market's identifier scheme comes from
  sellers' new pure contract `BusinessIdentifierCheck` (the schemes of the seller file). identity
  gains `FindAgentJoinInvitation`, `StartAgentInvitationAcceptance`, `AcceptAgentInvitation`
  (anonymous; agent token reads only, `sign-in.origin` counted, audit
  `identity.agent-invitation.accepted`) and `AgentJoinAccount` (`agent-self`), behind
  `IDENTITY_AGENT_JOIN`; agents never reaches `AgentAccessWriter` itself. Tests: an agent token
  is refused by the admin and seller acceptances, an admin token by every step of the agent join.
  Reviews (Hassan APPROVE, Mojtaba; part 3b): the redeemed-by-reserved CHECK also refuses a
  NULL reservation on a redeemed row; one open reservation per account (unique partial key);
  `reserve` never takes over a live reservation; the identifier is sealed before agents' unit
  opens (no key-service call under the row lock); a code under a key version no longer set is
  refused without counting (keep a retired key until every code under it has expired); when
  identity's accept throws, the reservation is kept (the account may exist) and ends on its own;
  `AgentJoinFacade` is a restricted contract (not on identity's index; only agents' join adapter
  imports it, `pnpm boundaries`). Accepted: the start checks the password before the code, so a
  valid token can be told from an invalid one; the token is long and counted per origin.
  Owed to B (suspend), Hassan: a revoke that lands between identity's accept and agents' redeem
  leaves an active agent account without an agents row (the redeem then refuses); B suspends that
  account's `agent_access` when the redeem finds its code revoked. The same outcome follows when
  identity's accept throws after committing and a retry takes the row once the kept reservation
  ends (Mojtaba). Owed to erasure (Mojtaba): the
  agents row's `display_name` is overwritten when the agent account is erased.
  The join pages of the portal and its BFF routes come with phase E. Owed to B2: the starting
  rate of a new agent is the code's `starting_rate_bps`, read through `joined_via_code_id`.
- Owed by later PRs (reviews of PR #1874, Hassan, Mohammad, Mojtaba):
  - From A2b: the Codespaces `start.sh` and `share.sh` and the laptop `dev-local.bat` do not start
    or share the agent portal yet (run `pnpm dev:agent` by hand); the portal has no password
    reset (FE-20261213-agents-portal-password-reset) and shows the support address of its own
    setting (FE-20261213-agents-portal-support-email-setting).
  - With the agent second-factor reset (B phase): an agent enrolment link and its mail, so an
    agent without an active factor can enrol again.
  - B (suspend an agent): suspending takes the `agent_access` row lock and revokes the sessions in
    the same unit, and `CompleteAgentSignIn` reads `agent_access` with that lock (the seller's
    item H), closing the window where a suspension committed during the code step still opens one
    session (refused on its next request today). Reviews of PR #1877, Mohammad and Hassan.
  - Tidy-ups from the same reviews: rename `AdminSecondStep` to a factor-population name and move
    the shared sign-in dependency and failure types from `sign-in-admin.use-case.ts` to
    `sign-in/`; the start-up check of agent controllers also refuses an injected class that is
    neither a use case nor on an allow-list (it reads constructor injection only today; the gate
    refuses every other rule for an agent at run time).
  - B1 identity part: done (see "Phase 2 B1, identity part" above). A consumer that should see
    agent accounts or agent invitations subscribes to the `v2` events too; none does yet.
  - B1 part 3 (Hassan on PR #1886): done in part 3b, except that when an agent email change or
    disable path comes, the old-address notices subscribe to the `v2` events.

## Deferred (also in the register, `docs/future-enhancements/items/`)

- FE-20261213-agents-phone-join-codes: join codes sent to a phone number, after SMS in identity.
- FE-20261213-agents-referral-link-at-seller-signup: an agent's link in seller sign-up, with admin approval.
- FE-20261213-agents-conversation-live-push: live push of new messages instead of polling.
- FE-20261213-agents-portal-password-reset: forgot and reset password in the agent portal.
- FE-20261213-agents-portal-support-email-setting: the portal shows the admin-set support address.
- FE-20261213-agents-without-abn: agents without a business identifier (AU: 47 % withholding and ATO reporting).
- FE-20261213-agents-other-rate-bases: other rate bases (share of the platform commission, gross).
