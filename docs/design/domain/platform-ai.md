# Platform AI: the AI Gateway (`platform/ai`)

**Author:** Mohammad (software-architect), from the owner-approved design
`design/ai-gateway/ai-gateway-design-fa.html` (version 3, project files), 2026-11-25
**Status:** Accepted on the owner's decision («ساخت», 25 Nov 2026), with the decisions of section 13. Reviewed on the design by Mohammad (software-architect), Hassan (security-tester) and Mojtaba
(database-designer), all "accept with changes", applied. This file is the `platform/ai` design
document that ADR-0019 decision 6 asks for; it is built in PRs G1 to G7 (section 12).
**Ground truth:** ADR-0019 (R1 to R15, decisions 3, 6, 7, 9, 10, 12), ADR-0052 (providers,
routes and regions; "ADR 3"), ADR-0053 (model choice in the admin panel), ADR-0026, ADR-0042,
ADR-0008 decisions 2 and 6, ADR-0018 decision 4, ADR-0020 decision 2.
**Code on main checked:** `apps/api/src/platform/ai` (`ModelGateway.complete`, `ModelProvider`,
`AnthropicMessagesProvider`, no streaming), `AI_KILL_SWITCH`, the `ASSISTANT_MODEL_*` variables in
`platform/config/app-config.ts`, the assistant's `assistant.spend_days` and
`subject-message-limits.ts`, catalog's `description-writer-switches.ts`, the settings store
`settings/domain/definitions.ts` (main 26bde02).

## 1. Where we start

A first gateway exists: `ModelGateway` in `apps/api/src/platform/ai`. Only that folder calls a
model, and only files on the checked-in allow-list (`apps/api/.dependency-cruiser.cjs`) import it.

| Topic                          | Today                                                                                                                 | State   | Code                             |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------- |
| One model entry point          | Every call goes through `ModelGateway.complete`, with a timeout, never inside a UnitOfWork                            | Ready   | `model-gateway.ts`               |
| Provider-neutral shape         | Messages, tools, token usage and stop reason are our own types                                                        | Ready   | `model-provider.ts`              |
| Provider                       | One adapter for the Anthropic Messages API, no streaming (on purpose: the whole answer is checked before it is shown) | Partial | `anthropic-messages.provider.ts` |
| Model choice                   | Two tiers, `fast` and `balanced`; model id, key and price per Market from `ASSISTANT_MODEL_*`, read at boot only      | Partial | `app-config.ts`                  |
| Fallback                       | None: an error means "unavailable" and the host flow completes without AI                                             | Missing | `model-gateway.ts`               |
| Kill switch                    | `AI_KILL_SWITCH` turns everything off                                                                                 | Ready   | `model-gateway.ts`               |
| Capability and seller switches | Each module reads its own: the assistant from its settings, the description writer from `settings` and `sellers`      | Partial | `description-writer-switches.ts` |
| Spend cap                      | Only the buyer assistant (`assistant.spend_days`); the description writer counts drafts per day only                  | Partial | `prisma-spend.repository.ts`     |
| Request limits                 | Per guest and per customer in the buyer assistant, on a PostgreSQL counter                                            | Partial | `subject-message-limits.ts`      |
| Usage record per call          | Only an error log (Market, tier, failure kind); no latency, model or cost                                             | Missing | `model-gateway.ts`               |
| Admin settings                 | Switch and tier per capability; provider and model were never panel settings (until ADR-0053)                         | Partial | `settings/domain/definitions.ts` |

## 2. Consumers

| Consumer                               | State                                | Task types                                    | Special need                                                                          |
| -------------------------------------- | ------------------------------------ | --------------------------------------------- | ------------------------------------------------------------------------------------- |
| Buyer assistant (`assistant`)          | Stages 0 and 1 built                 | chat with READ tools, extract, later vision   | High volume, a separate guest pool, a multi-round tool loop (each round is one `run`) |
| Seller assistant (seller panel)        | Designed 25 Nov, waits for «ساخت»    | understand an instruction, match a price list | Cap per seller, per-seller switch (SEL-25), tools only under the seller's own session |
| Admin assistant                        | No design (FE-235, owner: "not now") | summary, draft text, report explanation       | No tools under an admin (R9); the page supplies the input                             |
| Description writer (`catalog`, AIS-03) | Built                                | write                                         | Joins the central caps and usage record                                               |

The seller panel gets a chat window (ADR-0019 decision 2 as amended on 2026-11-25); the admin
panel does not.

## 3. Scope

- **In:** capability registry, switch evaluation, spend caps and limits, routing and fallback, a
  second adapter, usage record and monitoring, the admin pages «AI Models» and «AI Gateway», and
  the slot for the in-house model (Mondapac Intelligence) with shadow mode.
- **Out:** building or hosting the in-house model, the training pipeline, training-data export,
  semantic search (it goes to the search ADR), word-by-word streaming, and the admin assistant
  itself.
- **Fixed rule (R8):** no main platform flow depends on AI. Off, slow or out of budget, the flow
  completes without AI.

## 4. Architecture

The gateway is not a separate service. It is `platform/ai` inside `apps/api` and imports no
module. Where it needs another module's data it declares a port that the module implements.

| Job                               | Where                              | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Capability definition             | The owning module, in `contracts/` | Each module registers its capabilities at boot (`assistant.buyer-chat`, `catalog.description-writer.seller`, `catalog.description-writer.admin`, ...; one capability per audience). A spec carries task type, audience, seller-scoped or not, input and output token caps, max tool rounds, timeout and prompt version. The gateway validates only; an unknown or duplicate capability fails boot.                                                               |
| Field allow-list and output guard | The owning module                  | The gateway receives a request the module already built, so it cannot know where a field came from; the claim rule needs `certification` data. A CI test with a fake provider (ADR-0019 decision 9) proves no field outside the allow-list leaves.                                                                                                                                                                                                               |
| Switches                          | Gateway                            | Evaluated in this order: kill switch, capability switch for the Market, and the seller's switch through the `sellers` port when the capability is seller-scoped. A seller-scoped capability called without a seller id is refused; the module takes the id from the seller `ActorContext` or the loaded aggregate, never from input. An unregistered capability is off at run time. An acting-as session ("Login as Seller") is always off. Any error means off. |
| Budget and limits                 | Gateway                            | Reserve before the call, settle after it (section 7).                                                                                                                                                                                                                                                                                                                                                                                                            |
| Generic masking of personal data  | Gateway                            | Email, phone and card numbers are masked in every part of the request, tool results included. Second line of defence only: the field allow-list is the control that keeps address, phone and payment data out.                                                                                                                                                                                                                                                   |
| Router and adapters               | Gateway                            | Reads the task type's priority list and calls with a timeout (section 6).                                                                                                                                                                                                                                                                                                                                                                                        |
| Generic output check              | Gateway                            | Schema check, HTML and links made inert.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Usage record                      | Gateway                            | One row per call, never the text (section 10).                                                                                                                                                                                                                                                                                                                                                                                                                   |

```
module (contracts/: CapabilitySpec, field allow-list, guard)
   │  gateway.run(capability, context, request)
   ▼
platform/ai
   registry ─ switches (kill, Market, seller port) ─ budget reserve ─ masker
   ─ router (priority list, saver, breaker) ─ adapter (timeout) ─ output check
   ─ settle + usage row
```

## 5. API contract

**Internal contract.** Modules send no model name and no model tier (the tier went in G4d1); they
name the capability. One `run` is one model round: the buyer assistant, which loops over tools, calls `run`
once per round. Cost comes back on success and failure, because a provider may bill a call that
ran out of time.

```ts
gateway.status(capability, context: CallContext,
               opts: { sellerId?, timeoutMs? })
  → { on: true } | { on: false, reason: 'kill-switch' | 'emergency-stop' | 'off' | 'no-route' | 'over-budget' }

gateway.run(capability, context: CallContext, request: ModelRequest,
            opts: { sellerId?, timeoutMs?, turnId? })
  → { ok: true,  turn, route: { provider, model, attempt }, cost }
  | { ok: false, reason: 'off' | 'over-budget' | 'rate-limited' | 'unavailable'
                       | 'timeout' | 'rejected-output', cost }

CapabilitySpec = { id, audience: 'buyer' | 'seller' | 'admin' | 'system',
                   task: 'chat' | 'extract' | 'write' | 'vision', sellerScoped,
                   maxInputTokens, maxOutputTokens, maxToolRounds, timeoutMs, promptVersion }
```

**Interim (G1 to G4).** Until priority lists existed (G4b), the owning module passed its
capability's configured model tier (`ai-description-writer-tier`, the assistant's tier setting) as
`opts.tier`; G4d1 removed it, and a task type's models are only the Market's list (section 8). The
usage row records the resolved model id. Likewise the Market's on/off switch of a capability
stays where it is today (the assistant's settings, the description writer's setting) and the module
checks it before `status`/`run`; the gateway evaluates the kill switch, the acting-as state, the
audience, the seller switch through the `sellers` port and the route (the catalogue's route
conditions apply from G3). `status` takes the caller's `CallContext`, because the audience
and acting-as checks need the actor. `maxInputTokens` and `maxToolRounds` are declared and
validated from G1 and enforced by the gateway from G2; until then each module keeps its own caps.
From G2 `status` reads the budget in a read-only unit of its own and `run` writes it in short
units of its own, so neither is ever called inside a UnitOfWork (an open unit makes `status` answer
off); the assistant asks `status` after its settings unit. G4 moves both into the
`settings` definitions the gateway reads; the `tier` option went in G4d1. `opts.timeoutMs` may only
shorten the capability's `timeoutMs`.

**Caps enforced from G2.** `maxInputTokens` is checked before any call against an estimate of two
characters a token (the reservation uses the larger bound of one token a character). A capability
with `maxToolRounds` > 0 allows that many `run`s per user turn: the caller passes `opts.turnId`, a
random id per user message, and a `run` without one is off; the count is kept in memory on the API
instance that serves the turn. A capability with `maxToolRounds` = 0 allows one run and is never
sent tools. A refused input, an exhausted turn and a full cap all answer `over-budget` and are
counted as refusals in `ai_usage_days`.

**Provider contract.** `ModelProvider` stays and gains two things: image input and the processing
region identifier. Word-by-word streaming is not in this design, because the output guard and the
claim rule must see the whole answer before it is shown; the buyer assistant's current streamed
reply is sent after that check.

**HTTP contract for the in-house model.** One endpoint in our message format. The answer returns
the model version id and token counts. No text is retained; processing is in the Market's region
(Sydney for AU). Authentication is a server-only key or mTLS. The contract is locked with a version
number so the partner team can work in parallel (G6).

## 6. Routing and fallback

- **Priority list per task type.** For each Market and task type (chat, extract, write, vision) an
  ordered list of up to 3 models, which the admin sets in the External models tab (section 8). The
  gateway tries model 1, then 2, then 3 when one is down or slow. An assistant may have its own
  list when needed.
- **Saver mode.** When the month's spend reaches a threshold (default 80 %), the gateway puts the
  "saver model" the admin marked first for that task type, so an assistant stays on up to 100 %
  instead of switching off.
- **When to move to the next model:** only on an outage, a timeout, a server error or a provider
  rate limit. Never on a refusal or an invalid output. The second attempt's cost is reserved before
  it is sent.
- **Circuit breaker.** A provider that fails several times in a row is set aside for a few minutes
  and requests go straight to the fallback; the monitoring page shows it.
- **Evaluation gate.** Per ADR-0019 decision 9, a pass is bound to provider, model and prompt
  version. The result is recorded in a file in the repository, which the router reads. A model that
  has not passed a capability's evaluation is neither its primary nor its fallback: save-time checks
  are not enough, so at call time the router skips any model without a recorded pass for that
  capability, provider, model and current prompt version. With no model left, or no valid fallback
  during an outage, the capability is off (R8).
- **Data gate.** A fallback must also meet ADR-0019 decision 3 (no retention, no training,
  processing in the Market's region). A model whose region is not recorded cannot be chosen.
- **Fallback route (owner decision, Q1).** The same model through a second hosting route in the
  Market's region (for AU, for example Amazon Bedrock in `ap-southeast-2`), so the evaluation and
  prompt stay the same. It covers an outage of the primary service, not a fault of the model
  itself. It is usable only once its catalogue row carries Hassan's verification (ADR-0052
  decision 2); the router reads only the row.
- **Shadow mode (in-house model).** A share of requests is also sent to the second model; its answer
  is never shown to anyone or stored. Only metrics are compared: tokens, latency, valid-output rate
  and guard-rejection rate. Shadow runs only for single-round capabilities without tools and its
  cost comes out of the same budget. Before the first shadow request the partner endpoint must meet
  ADR-0052 and Hassan approves it. Customer data goes to shadow only with the owner's written
  approval.

**Built in G3 (code in `apps/api/src/platform/ai/catalogue/`, `evaluations/`, `routing/`).**

- The route catalogue is one file per route (`anthropic.ts` for Anthropic's own API, `bedrock.ts` for
  Amazon Bedrock's Messages API endpoint in `ap-southeast-2`); a row holds the exact model id, the
  model family, the region, Hassan's no-retention and no-training check (`dataTerms`), the list
  price and the retirement day. No row carries a check yet (ADR-0052 verification log empty), and
  the Anthropic API rows have no region recorded, so no route is usable and every capability is off
  until Hassan records a row. Evaluation passes live in `evaluations/results.ts` (empty), bound to
  capability, provider, family and prompt version; a pass of a family holds on each of its routes.
  The one exception (an evaluation run may use a row without a pass) is the router's
  `evaluationPlan`, which only the evaluation gateway calls; `plan` never takes a row without a pass.
- Region pinning (Hassan, G3 review): a Bedrock row's model id is the in-region id (`anthropic.…`)
  or Australia's profile (`au.anthropic.…`), never a cross-region profile (`global.`, `apac.` …).
  A checked-in Anthropic API row records no region until the adapter sends a region control. The
  adapter never follows a redirect.
- A task type without a Market list (G4b settings) used, until G4d1, the one family the module's
  tier named (`ASSISTANT_MODEL_FAST` or `_BALANCED`). Since G4d1 it has no route: its capabilities
  are off (R8). The router expands each family of the list to its usable rows, provider route first, at most 3 attempts. Market residency and the
  saver model were Market configuration `aiRouting` until G4b (the saver model is now a setting;
  the residency stays configuration until INTL-53).
- An attempt moves to the next route on a timeout, a server error, no answer, a rate limit, or a
  route that refuses its key or model (401, 403, 404); never on a request the provider cannot take
  (400, 413, 422: `rejected`) or a model refusal. Each attempt reserves before it is sent (call id =
  reservation id), at the dearest route of the plan, and is recorded with its attempt number; a call
  on a route after the plan's first (also when the breaker skipped the first) counts in
  `ai_usage_days.fallbacks`. Routes without a key, or set aside, are skipped before any budget is
  held. With a fallback that can be tried now, an attempt takes two thirds of the time left; a
  fallback needs 250 ms left of the run's timeout.
- The circuit breaker is per API instance, per Market and route: 3 route failures in a row (server
  error, no answer, rate limit, refused key or model; never a timeout, which may be one slow
  request) set the route aside for 2 minutes, then one trial call, taken right before it is sent
  (FE-20261125-ai-gateway-shared-breaker). When `status` says on but every route is set aside, `run`
  answers `unavailable`.
- Saver mode reads the Market's month counter (held, which includes spent) against its month cap;
  the saver model goes first only when it is usable and cheaper than the first model.
- The second adapter is the same Messages adapter with Bedrock's regional host and a Bedrock API key
  as a bearer token (`AI_BEDROCK_API_KEY`, or the key of Settings > Connections). The provider-reported region check is deferred
  (FE-20261125-ai-gateway-region-check); Bedrock prices are first-party list prices until Kazem
  records Bedrock's (FE-20261125-ai-gateway-bedrock-price).

### Test-only route (ADR-0058, 6 Dec 2026)
`AI_TEST_ROUTES=anthropic-api` (development and test stacks only; refused at boot otherwise) makes
the `anthropic-api` rows skip the recorded data-terms check and the Market's residency region. The
key, the retirement day and the evaluation gate still apply. Synthetic or operational-test data
only. The evaluation workflow takes a required `route` input and sets it only for `anthropic-api`.
Each recorded pass names the route it was measured on (`measuredOn`); a pass measured on a route
without a recorded check counts only on a stack where that route is test-only, so production needs
the run again on the Bedrock route before the Market goes live.

## 7. Cost and limits

- **Unit.** Cost is recorded in US micro-dollars, because providers bill in dollars; the panel also
  shows an approximate amount in the Market's currency.
- **Caps.** Daily and monthly per Market, per capability, daily per seller, and a separate guest
  share so guest traffic cannot use the whole budget. Caps are hard: when one is full, the
  capability is off until the next day or month.
- **Reserve before the call.** The largest possible cost is reserved first, at the price of the most
  expensive model on the route, and settled with the real figure after the answer, so concurrent
  requests cannot pass the cap. Before the reservation the gateway reads the counters without a
  lock, so a call that cannot fit is refused before any Market row is locked. A reservation not
  settled (a server died, or the settle failed three times) has an expiry, and a scheduled job
  counts its whole estimate as spent: the call may have been billed, so a failure over-counts and
  never under-counts (Hassan, PR 1348 M2). A late settle then writes the call's row only.
- **Status.** `status` answers over-budget once a cap of the scope cannot take the most one call of
  the capability can cost (its largest input and its whole output allowance at the plan's price),
  so the host flow shows its non-AI path instead of an answer that fails (Hassan, PR 1348 M1).
- **Cost guards.** Each capability has an input token cap, an output token cap and a max tool-round
  count. Guest-id creation is limited per IP.
- **Alerts.** At 80 % of a cap the admin is notified. At 100 % the capability switches off and at
  most one more notice is sent per day. (Deferred: FE-20261125-ai-gateway-budget-alerts; G2 counts
  and refuses only, and a full cap switches the capability off without a notice.)
- **Message limits** stay in the module: the gateway counts model rounds, not user messages.
- **Cap values (G4a).** The `settings` module's AI Gateway settings (ADR-0042 store, versioned,
  audited): `ai-cap-market-day`, `ai-cap-market-month`, `ai-cap-capability-day`, `ai-cap-seller-day`
  and `ai-cap-guest-day`, each `none` (the default: counted, not enforced) or whole US
  micro-dollars up to 10^12; 0 allows nothing. The gateway reads them with the emergency stop through
  the port `AiGatewayControls` (`platform/ai/gateway-controls.ts`, implemented by settings) once per
  `status` and `run`; a read that fails is off (R8), and a stored value the definition no longer
  allows is read as 0. The Market configuration's `aiBudget` section is removed; no real Market
  file had it (only the ZZ test fixture), so no cap is lifted and no data moves (ADR-0042 decision
  6), and a file that still has it fails at boot. The reader is a port read, not a use case: the
  gateway calls it for every actor it serves, the system actor of an asynchronous capability
  included, and no access rule kind of ADR-0018 decision 4 admits every actor (adding one amends
  that decision); it answers only the caller's Market and never leaves the server. The guest pool is
  the buyer capabilities' calls by anonymous visitors.
- **Moving the buyer assistant's cap.** G2 only counts in parallel and moves nothing.
  `assistant.spend_days` moves to the gateway in its own later PR, in steps (section 10).
- **Built in G4d2 (a capability's own caps; the buyer assistant's caps move to the gateway).**
  `AiCaps.capabilities` maps a capability id to its own `{ day, month }` (micro-dollars, null not
  capped); `settings` fills it only for the buyer chat (`AI_BUYER_CHAT_CAPABILITY`, a string
  constant, with a contract test that it is a registered capability) from `ai-cap-buyer-chat-day`
  and `ai-cap-buyer-chat-month` (`none` or 0 to 10^12, safe value 0, defaults 10 000 000 and
  200 000 000, the assistant's former US$10 and US$200, so a Market without a row is not
  uncapped). On the Limits tab and in `GET settings/admin/ai-gateway`; the day cap may not be
  above the month cap when both are numbers (`validation.failed`, path `ai-cap-buyer-chat-day`,
  checked on the page as it would stand, before any proof); raising or lifting either spends
  `settings.ai-gateway-limits.raise`, lowering spends none; audited as `settings.ai-cap.changed`.
  **The day line uses the stricter of the capability's own day cap and `ai-cap-capability-day`**
  (each when set). **Every reservation also holds the capability's month counter** (period
  `month`, scope `capability`, the Market's month), capped by the capability's own month cap or
  counted only: one more conditional UPDATE per attempt, and a month cap set in the middle of a
  month counts the whole month. A reservation row records it (`capability_month`), so the settle
  and the sweeper correct exactly the lines it held: a reservation of a release before G4d2 (false)
  never touches the month counter. `AiGateway.capabilityCapReached` answers which of the
  capability's own caps cannot take its largest call (the `status` measure), read by a module
  through `CapabilityUsageReport.capReached` outside any unit. The assistant no longer validates,
  stores or audits the caps (its PUT refuses the two fields as unknown); a full cap is the
  gateway's `over-budget`, which the assistant answers `assistant.paused`, and after a turn it asks
  `capReached` and records the day's "cap reached" with the `AssistantSpendCapReached` event once
  a Market day, in a unit of its own after the turn's (the storefront read still answers off while
  the gateway is over budget, as since G2). Migration `20261126030000_ai_gateway_buyer_chat_caps`
  adds `capability_month` (default false), copies each Market's latest assistant caps (cents x
  10 000) to settings rows and history rows (version 1, the admin and time of that assistant
  version, no note) only where they differ from the defaults, and fills the capability month
  counters from the day counters (`ON CONFLICT DO NOTHING`, rerunnable); its `down.sql` removes
  the two settings' rows and history, the capability month counters and the column. During the
  rollout the month counter is not exact both ways (accepted, rollout window only, no reconcile
  job; Mojtaba, PR 1374): the few reservations in flight when the backfill ran stay held there
  for that month (over-count), and reservations old pods make after the backfill land on the day
  rows only, so the month counter misses their cost (under-count) until the old pods are gone.
  The column is added last in the migration (its lock is held briefly; `lock_timeout` 1 s). The
  `down.sql` runs in one transaction and never loosens a cap silently (Hassan, PR 1374 L1): a
  gateway cap stricter than the assistant's latest value is first carried back as a new assistant
  settings version (floor of micro-dollars / 10000 cents; below the column's 100-cent minimum it
  is carried as 100, the strictest the CHECK allows); a looser cap saved on the gateway page after
  the migration is lost on rollback. **Advisory day-not-above-month** (Hassan L3): the Limits tab
  refuses a day cap above the month cap, but a revert of a rejected review is never blocked and
  can leave that pair; the gateway enforces the day line and the month line independently on every
  call, so the stricter one holds. The settings side of the data move is in
  docs/modules/settings/notes.md. The assistant's cap columns stay
  (FE-20261126-ai-gateway-drop-assistant-cap-columns).

## 8. Admin panel: «AI Models» and gateway settings

Under Settings › AI a section **AI Models** with two tabs, plus an **AI Gateway** page for caps and
monitoring. Per ADR-0042 the settings are defined in the `settings` module, with their permissions
and API there; the gateway reads them through a port. Choosing a model in the panel conflicts with
ADR-0026 decision 9 and ADR-0042 decision 7, so ADR-0053 supersedes those points.

**Tab 1: External models.**

- **Add model.** The admin picks a provider from the connected providers, then a model from that
  provider's allow-list. Model ids are never typed, because one key usually reaches several regions
  and preview versions. The allow-list is changed by PR and Hassan approves it with the connection;
  each row has the exact model version, region, no-retention status, input and output price and
  retirement date. Any id outside the list is refused on the server. When a provider returns the
  processing region, the gateway checks it too: a mismatch is a failed call, the route is set
  aside (circuit breaker) and a security alert goes to Kazem and Hassan.
- **Price.** From the price table in the repository, never from the panel: a price below reality
  would shrink the reservation and void the cap. Each month the gateway's total is compared with the
  provider's invoice and a mismatch raises an alert.
- **Evaluation.** A new model is "not evaluated". "Run evaluation" runs each capability's synthetic
  evaluation set on the real model in a background job. The estimated cost is shown first and
  confirmed with TOTP; the cost comes out of a small separate evaluation budget, not the assistants'
  caps. One run per model at a time; closed once spend reached the saver threshold. A panel result
  is only a "pass candidate", bound to provider, model, prompt version and evaluation-set version; it
  becomes "passed" when a small PR records it in the results file. A model enters a task type's
  list only if it passed the evaluation of every capability of that task type in the Market; the
  router still skips a model not passed for the calling capability (section 6). An evaluation or
  playground run may use a catalogue row that meets every other condition of ADR-0052 decision 3,
  with synthetic samples only.
- **Priority.** Per task type a list of up to 3 models plus one saver model. Each assistant uses
  these lists by default and may get its own. The same server checks apply to every list, to the
  saver model, to an assistant's own list, to a revert and to the auto-rollback limits. The saver
  model must be cheaper than model 1.
- **Scorecard.** Cost per 1000 requests, error rate, p95 latency, number of times the next model
  stood in, evaluation result; from the last 30 Market days of `platform.ai_calls` (the day rows
  have no model column; amended in G5e). One Market's read is reused for 60 seconds. The
  evaluation result counts a pass on any route of the family, not only the Market's routes.
- **Playground.** The admin runs ready evaluation samples (no customer data) on two models side by
  side. The server accepts only a sample id; no free text from the browser reaches a model. Runs are
  limited per admin per day and paid from the evaluation budget. Answers are shown as plain text,
  never HTML.
- **Change preview.** Before saving: a summary of the changes and the estimated monthly cost change,
  from the last 30 days' usage.
- **Retirement alert.** The admin is notified 30 days before a model's retirement date; a retired
  model leaves the lists automatically.

**Tab 2: Mondapac Intelligence (in-house model).**

- **Stage per task type:** off, shadow (metrics only), percent, or default. In default the in-house
  model is first in the priority list and external models are its fallback.
- **Auto rollback.** In percent or default, if the error rate or guard-rejection rate passes the
  limit the admin set, the gateway returns to external models by itself and tells the admin
  (built in G6d3, below). The
  server has a ceiling for these limits (for example 5 %) and a minimum sample size. Tightening a
  limit needs no confirmation; loosening one needs TOTP.
- **Roll back to the previous version:** one button, if that version passed its evaluation.
- **Conditions:** a stage other than off is accepted only if the in-house route is usable under
  ADR-0052 decision 3 and that version passed its evaluation; the same holds for "roll back to the
  previous version". The endpoint address changes only by PR. Customer data reaches shadow only
  once the owner's written approval is recorded in ADR-0052.
- **Built in G6a (contract and adapter, no stage yet).** The in-house model is the route kind
  `in-house-http` of provider `mondapac`, called through the HTTP contract `mondapac-model/1`
  (`platform-ai-in-house-contract-v1.md`, the document shared with the partner team). The adapter
  (`in-house-http.provider.ts`) sends our own message format and checks the answer strictly: the
  exact model version echoed (another version or contract counts as the route being down), token
  counts required and output within `maxOutputTokens`, only tools the request offered with an
  object input and unique ids, an uncompressed UTF-8 body read as a stream and cut at 1 MiB,
  redirects never followed. The endpoint is the catalogue row's `endpoint`, by PR only
  (`catalogue/in-house.ts`, empty for now): it must be written exactly as it is called (`https://`,
  lowercase ASCII DNS host, no IDN, special-use or wildcard-IP name, no port, user, query, fragment
  or escapes), the call address is built from its parsed form, and every in-house row shares one
  origin because the Market's one key (`AI_IN_HOUSE_API_KEY`, bearer token; mTLS:
  FE-20261126-ai-gateway-in-house-mtls) goes to it (Hassan, G6a review). A family belongs to one
  provider. A `mondapac` family is never an External models choice nor in its scorecard
  (`router.families()` is external only; `inHouseFamilies()` lists the rest), and the router skips
  it in an external list or as the saver model even when a stale or restored value names it
  (shown as `in-house-model` since G6b; Mohammad, G6a review 9). The evaluation and
  playground server routes can take an in-house family on purpose, so a version can earn its pass;
  their panel lists stay external until G6e. Each route kind has its adapter behind one
  `ModelProvider` (`route-providers.ts`). No migration: `ai_calls.provider` takes any provider id.
- **Built in G6b (stage settings, no routing yet).** The Mondapac Intelligence tab's settings live
  in `settings.market_settings` (ADR-0042; no migration): per task type `ai-in-house-stage-<task>`
  (off, shadow, percent, default; off by default and when a stored value is not allowed),
  `ai-in-house-model-<task>` (`none` or one in-house family; "roll back to the previous version" is a
  change or a panel revert of this value), `ai-in-house-shadow-<task>` (0 to 100 %) and
  `ai-in-house-rollout-<task>` (0 to 99 %; 100 % is `default`); for the Market the auto-rollback
  limits `ai-in-house-rollback-errors` and `ai-in-house-rollback-guard` (1 to 50 tenths of a percent:
  the server ceiling is 5 %, so no limit switches the rollback off) and
  `ai-in-house-rollback-sample` (100 to 10,000 calls in the window before the rates are judged: a
  floor against noise, a top so a quiet Market is still judged). The bounds are platform/ai's
  (`own-model/in-house-stage.ts`; a contract test keeps settings' copies equal). Routes: `GET` and
  `PUT settings/admin/ai-models/in-house` (view key `settings.ai-gateway.view`, protected manage key
  `settings.ai-models.manage`); history and panel revert through `ai-models/history` and
  `ai-models/revert`, which take these codes too. A change that sends more to the in-house model or
  slows its rollback (a stage other than off, another model, a share raised, a limit or the sample
  raised) spends the step-up `settings.ai-in-house.raise` in the change's unit; switching off,
  lowering a share and tightening need none; a review revert never makes such a change
  (`loosensAi`). Server checks, on the page as it would stand and before any proof is spent
  (`AiModelChoices.checkInHouse`): the stage is one the gateway serves (`stage-not-served`:
  `SERVED_IN_HOUSE_STAGES` was `off` only until G6c added shadow; G6d2 added percent and default), shadow
  needs the owner's written approval for the Market recorded in ADR-0052 (`shadow-not-approved`:
  `SHADOW_CUSTOMER_DATA_APPROVALS`, per Market as residency and data categories are, set by that PR
  only with the security review; every shadow call carries a real caller's request), a stage other than off needs a model (`no-model`), the model is an in-house family
  (`unknown-model`, `external-model`, checked even while off) and, while the stage is not off,
  usable in the Market for every capability of the task type with its evaluation pass (readiness
  conditions 1 to 5: `not-checked`, `region`, `no-key`, `retired`, `not-evaluated`,
  `task-unsupported`, and `no-capability` for a task type without one), and the stage's own share is
  above 0 (`no-share`). Audited per setting (the model as a count, no free text), high risk where
  the area is reviewed; the in-house model has its own audit action
  (`settings.ai-in-house-model.changed`) that also says whether the version changed, so a rollback
  from one version to another is visible (the families are on the history row). Any move between
  two live stages (for example default to percent) asks for the code too: conservative, since off
  is always free and is the emergency path; the panel (G6e) does not call it "loosening". A review
  revert never takes the model away from, or sets the share to 0 for, a live stage (Hassan, G6b
  review 1). The gateway reads these settings from G6c, and G6c and G6d read them only through
  `inHouseStageInForce` and `rollbackLimitsInForce` (`own-model/in-house-stage.ts`): a stage not
  served, shadow without the Market's approval, or a live stage without a model or its share is off,
  and a stored limit is clamped into the server bounds (Mohammad, G6b review 1). They check every
  route again on each call, with an acceptance test that a stored live stage whose model is retired
  or not evaluated serves no in-house call (Hassan, G6b review 2). While the catalogue has no in-house row (`catalogue/in-house.ts`)
  every stage but off is refused, so AI stays off.
- **Built in G6c (shadow runs).** `SERVED_IN_HOUSE_STAGES` is `off` and `shadow`. The gateway reads
  the in-house settings with its other settings (`AiMarketControls.inHouse`, settings' reader) and
  serves them only through `inHouseStageInForce` (`inHouse.rollback` is carried for G6d, which reads
  it only through `rollbackLimitsInForce`). Before the external call of a capability, the shadow
  runner (`own-model/in-house-shadow.ts`) decides whether the call is in the shadow sample; all must
  hold, else nothing reaches the in-house model: the capability takes one round without tools; its
  task type's stage in force is `shadow`; the owner approved, for the Market, every data category
  the capability declares; its evaluation suite has its own check of a real answer
  (`EvaluationSuite.shadow`: `valid`, `invalid` or `guard-rejected`; the description writer's uses
  its draft guard); the call falls in the stage's share; the in-house family has a usable route for
  the capability now, checked again on this call (`AiRouter.inHousePlan`: Hassan's check, region,
  key, not retired, a pass at the prompt version; FE-20261126-ai-gateway-in-house-call-time-recheck
  for shadow); fewer than `MAX_SHADOW_IN_FLIGHT` (8) samples of the process are out (the slot is
  taken at sampling, so a burst cannot pass it, and given back when the external call is not sent
  or the shadow call ends); and the application is not closing. The external call then goes as
  always. Once it was sent, the switches (emergency stop, capability and seller switch, acting-as),
  the stage and the approval are evaluated again, and the shadow call takes the same masked
  request, never awaited by the caller; its answer is dropped. It is counted on the Market's and the
  capability's budget only, never on a seller's or the guest pool's (the experiment is the
  platform's cost; owner decision, 26 Nov 2026); a shadow call refused for
  budget counts no refusal. On close, sampling stops and the shadow calls still out settle before
  the database pool closes (`beforeApplicationShutdown`; the pool closes in
  `onApplicationShutdown`). Each call keeps its row in `platform.ai_calls`: the shadow call with
  `shadow` true, both calls of a sample with its `shadow_sample` id (so a sampled external call that
  failed is still known), and each `ok` call of a sample with the capability's check in
  `output_check`; so the two models' valid-output and guard-rejection rates, failures, tokens and
  latency compare on the same requests; no text is kept. The day rows count only the shadow cost,
  not a request, and the scorecard (G5e) leaves shadow rows out, so the Overview's cost per request
  includes shadow cost until G6e labels it. The reading and comparison of these numbers is G6e's
  (FE-20261126-ai-gateway-shadow-metrics-read). Shadow calls share the circuit breaker of the
  in-house row: in G6d a failing endpoint sets the route aside for live calls too, and the
  auto-rollback counts served calls only, so a failure is not counted twice.
  **Data categories (FE-20261126-ai-gateway-shadow-approval-per-category).** Each capability
  declares the data categories its requests carry (`dataCategories`, from ADR-0019 decision 3:
  `seller-text`, `certificate-file`, `seller-file`, `customer-message`, `order-status`, `order-tracking`; the
  description writers `seller-text`, the buyer chat `customer-message`; a contract spec per module
  pins them, so a change meets the security review). The owner's approval in
  `SHADOW_CUSTOMER_DATA_APPROVALS` is per Market with its approved categories: a capability with a
  category outside it is never sent to shadow, and the panel takes `shadow` for a task type only when
  at least one capability of it is fully approved (`shadow-not-approved`). The approvals stay empty,
  and the catalogue has no in-house row, so no shadow call is sent: AI stays off until Hassan's
  approval and the AWS evidence (readiness conditions 1 to 6) are recorded.
- **Built in G6d1 (health check, no routing yet; FE-20261126-ai-gateway-in-house-health-check).**
  The contract has a health address (`GET <endpoint>/v1/health`, contract section 6): with the
  Market's key and the contract header, no body, the server lists the model versions it serves now.
  The adapter (`InHouseHttpProvider.health`) answers healthy only for HTTP 200, this contract and the
  row's exact version listed, from an uncompressed body of at most 64 KiB and 50 versions, no
  redirect; anything else or no answer in 5 s is not healthy, and it never throws.
  `ModelGateway.healthy` keeps the key as for a call (false under the kill switch, without the
  Market's key or for another route kind). `InHouseHealth` (`own-model/in-house-health.ts`) keeps,
  per Market and row in the memory of one API instance (like the circuit breaker), the last answer:
  `healthy` never waits, answers true only for a check that said so less than 60 s ago, and starts
  one check in the background (one at a time per Market and row) when there is none or it is 30 s
  old, so a row in use stays fresh and the first call after a pause goes external (fail closed).
  No budget, no request text, no row is written. G6d2 routes a percent or default call to the
  in-house model only through a healthy row; shadow does not need it (its answer reaches no one and
  its failures are measured). The panel (G6e) may show the same answer.
- **Built in G6d2 (percent and default routing).** `SERVED_IN_HOUSE_STAGES` is every stage. For
  a capability call, `InHouseRollout.live` (`own-model/in-house-rollout.ts`) decides whether the
  in-house model answers it; all must hold, else the call goes to the external models as always:
  its task type's stage in force (`inHouseStageInForce`) is `percent` or `default`; in `percent` the
  call is in the share (a draw per call, or for a capability with tool rounds the turn's bucket, a
  hash of the Market, the capability and the turn id, so one turn stays on one model); `default`
  takes every call; the in-house family has a usable route for the capability, checked again on
  this call (`AiRouter.inHousePlan`, the call-time recheck of FE-20261126-ai-gateway-in-house-call-
  time-recheck: Hassan's check, region, key, not retired, a pass at the prompt version); and that
  row is healthy now (G6d1). The plan is then the healthy in-house routes first and the Market's
  external list behind them as the fallback (`livePlan`: at most 3 attempts, with room for one
  external route when the Market has one), counted on the caller's usual budget scope like any
  call; a task type without an external list stays `no-route`, even in default. A live call is
  never also a shadow sample (one stage per task type); the capability's own check of a served
  answer joins in G6d3, which widens the `ai_calls` CHECK that keeps `output_check` to shadow
  samples. `status` and the capability cap read count the in-house routes in the most
  a call can cost. Unlike shadow, no extra owner approval of data categories is asked: the call
  goes to one model, under the same readiness conditions as an external route (ADR-0052 decision
  3). Hassan confirmed this reading in his G6d2 review: ADR-0052 decision 6 asks the owner's
  approval only for shadow, the extra copy, and percent and default need none beyond decision 3
  (recorded here, as an Accepted ADR is changed only by a superseding one). The auto-rollback (G6d3) merges before any in-house catalogue row is added; until then the
  catalogue has none, so every stage but off is refused and AI stays off.
- **Built in G6d3 (auto-rollback).** After a call the in-house model was chosen to answer,
  `InHouseRollback.judge` (`own-model/in-house-rollback.ts`) counts, in the background and at most
  every 30 s per Market and task type on one instance, the task type's served (not shadow)
  in-house calls of the last hour, counted only from the task type's last settings change (stage,
  model or percent share), on the family's model versions and the task type's capabilities
  (`AiUsageStore.servedTotals`, a range on the `ai_calls` index of at most an hour). On at least
  the minimum sample, an error rate (calls not `ok`) or a guard-rejection rate (answers the
  capability's own check marked `guard-rejected`, now kept on served in-house calls too: the
  `ai_calls` CHECK no longer asks for a shadow sample) strictly above its limit records a rollback
  in `platform.ai_in_house_rollbacks` (task type, family, stage, reason, the counts and the limits
  in force; numbers only, inserted once, never changed) and logs `ai.in-house.rolled-back` for the
  operators. The limits are read only through `rollbackLimitsInForce`. Before routing a live call
  the gateway asks `heldOff`: a task type whose latest rollback is later than its settings' last
  change (`AiInHouseControls.changedAt`, from settings' rows) is served as off, so its calls go to
  the external models, until an admin changes that task type's stage, model or share after the
  rollback (a raise needs the step-up, G6b). One instance reads a Market's rollbacks at most every
  10 s and holds its own rollback at once; a read that fails holds every live stage off (fail
  closed). Only numbers feed the rule, never a model's text (R2). A capability whose evaluation
  suite has no output check produces no guard rejections, so only its error rate can roll it back.
  The minimum sample is at least 100 served calls in the window, so a low-traffic Market may never
  reach a verdict; its calls still fall back to the external models on any failure
  (FE-20261127-ai-gateway-in-house-rollback-low-traffic). Telling the admin in the panel
  and by notification is G6e's (FE-20261127-ai-gateway-in-house-rollback-notice).
- **Built in G6e1 (Mondapac Intelligence tab, panel only).** Settings > AI Models, tab Mondapac
  Intelligence (`apps/admin/src/ai-models/in-house-*`), on the G6b routes (`GET` and `PUT
  settings/admin/ai-models/in-house`, history and revert through `ai-models/history` and
  `ai-models/revert`); no API change. Per task type the stage in force, the stage (off, shadow,
  percent, default, each with one line on what it does), the in-house model chosen only among the
  families the server lists as usable for the task type (a saved one that is no longer usable stays
  visible with its problem), and only the share of the chosen stage (shadow 0 to 100 %, percent 0 to
  99 %). The Market's rollback limits are typed in percent with one decimal (0.1 to 5.0, sent as
  tenths of a percent) and the minimum sample in calls (100 to 10,000). A value outside these bounds
  is shown on its field and nothing is sent; the server checks everything again and a refused field
  is listed by its setting with its problem (`shadow-not-approved`, `no-share` and the rest). A
  preview lists each change before saving; the page never decides what needs the two-step code (the
  server asks for `settings.ai-in-house.raise`, and the step-up dialog names it). "Roll back to the
  previous version" is choosing it in the model field or restoring it from the history of that
  task type's model setting, which passes the same checks. A live or shadow stage whose saved model
  can no longer be used is an alert (the gateway serves it as off); with no in-house family in the
  catalogue a note says every stage stays off. The history is the server's 50 rows, not a super
  list, as on the External models tab. Still to come in G6e: the rollback read and the admin notice
  (G6e2, FE-20261127-ai-gateway-in-house-rollback-notice), the rollback banner on this tab (G6e3),
  the shadow comparison (FE-20261126-ai-gateway-shadow-metrics-read) and in-house versions on the
  Evaluation and Playground tabs (FE-20261127-ai-gateway-in-house-eval-playground-tabs).
- **Built in G6e2 (rollback read).** `GET settings/admin/ai-models/in-house` (AI Gateway view key)
  also answers `rollbacks`: each task type's latest row of `platform.ai_in_house_rollbacks` (family,
  stage, reason, the counts and the limits it was judged on, its time; numbers and codes only) and
  `heldOff`, judged by the gateway's own rule (`heldOffBy`, the same change times through
  settings' `inHouseChangedAt`). Settings reads it through `InHouseRollbackStatusRead.status`
  (`own-model/in-house-rollback-status.ts`, no model call), fresh in a read-only unit (one index
  lookup per task type on `(market_id, task, rolled_back_at DESC)`), never from an instance's 10 s
  reuse; a failed read fails the request rather than showing no rollback. The panel banner is
  G6e3's.
- **Built in G6e2 (rollback notice).** Right after the read-write unit that inserts the rollback's
  row, in a unit of its own, `InHouseRollback` tells settings through the port
  `AI_IN_HOUSE_ROLLBACK_NOTICES`
  (`gateway-controls.ts`, bound like `AI_GATEWAY_CONTROLS` through `AiModule.register`), with the
  Market's system actor (asynchronous AI work, R3) and a correlation id of its own. Settings
  appends `settings.ai-in-house-rolled-back.v1` (task type, stage, reason; aggregate the rollback's
  id, version 1) to its own outbox (`settings.outbox`, new in this PR, as every module's), at most
  once per rollback. The rollback (the safety control) never depends on the notice path: an event
  that cannot be written is logged as `ai.in-house.rollback-notice-failed` and not retried, while
  the stage stays held off and the operators' log and the tab's read still show the rollback
  (FE-20261127-ai-gateway-in-house-rollback-notice-retry). Notifications makes it the admin bell notice
  `admin.ai-in-house-rolled-back` (codes only), shown to the admins who hold
  `settings.ai-models.manage`, the ones who may resume the stage (a change with a fresh two-step
  code). The event carries no count, family or model text (R2: only numbers decided the rollback,
  and the notice is not model output). The admin panel's text for the new kind comes with G6e3.
- **In-house route readiness (before any stage other than off).** All of these must hold, else
  every stage stays off (ADR-0052 decision 3, ADR-0053 decision 3): (1) a PR adds the row:
  endpoint, region, exact model version id, the price the platform counts it at, retirement day;
  (2) Hassan records his check of no retention, no training and the region in `dataTerms` and in
  ADR-0052's verification log; (3) the connect-time address check is built BEFORE the first in-house row is added, because
  the evaluation job reaches a usable row with no stage (FE-20261126-ai-gateway-in-house-connect-check:
  the endpoint never resolves to a private, loopback or link-local address; until then
  `checkedInCatalogue` refuses any `in-house-http` row); (4) Kazem puts the Market's key in the secret store; (5) the
  version has a recorded evaluation pass for the capability (`evaluations/results.ts`); (6) for
  shadow with customer data, the owner's written approval is recorded in ADR-0052. The health
  check (FE-20261126-ai-gateway-in-house-health-check) comes before percent or default (G6d).
- **G6 slices.** G6a contract and adapter; G6b stage settings per task type (off, shadow, percent,
  default; shares; rollback limits with server ceiling and minimum sample; TOTP rules); G6c shadow
  runs (single-round capabilities without tools, metrics only, same budget); G6d percent and
  default routing with auto-rollback; G6e the panel tab (with in-house versions on the evaluation
  and playground tabs). Stage, shadow and rollout code goes in `platform/ai/own-model/`.

**AI Gateway page.** Tabs Overview (today's and this month's cost against the caps, requests,
errors, latency and fallbacks per capability), Limits (caps, guest share, alert and saver
thresholds) and Capabilities (state of each capability, linking to its own settings). The
emergency stop for all AI of a Market sits on top of this page. Switches that exist today (the
description writer's, the buyer assistant's) are not rebuilt.

| Set in the panel                                           | Not in the panel                                                                                                                                                                                                                        |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add a model from the allow-list of the connected providers | The per-provider model allow-list and its price table (by PR). Connecting a new provider: Kazem puts the key in the server's secret manager and Hassan approves the no-retention contract and region; the panel only shows "connected". |
| Priority list per task type and saver model                | API keys                                                                                                                                                                                                                                |
| In-house model stage and auto-rollback limits              | The in-house endpoint address (by PR only)                                                                                                                                                                                              |
| Caps, guest share and thresholds                           | Safety rules, field allow-lists, masking, prompt text and evaluation sets                                                                                                                                                               |
| Emergency stop for one Market                              | The server-wide `AI_KILL_SWITCH` (Kazem only)                                                                                                                                                                                           |

- **Permissions:** `settings.ai-models.manage` and `settings.ai-gateway.manage` to change,
  `settings.ai-gateway.view` to see, named per ADR-0042. Each admin changes only their own Market.
  Only a senior admin is given the change permissions (owner decision, Q4): the two manage keys are
  protected permission keys that only the Platform Administrator role may grant (identity brief
  R11), so a key in any other role is a deliberate, audited Platform Administrator decision; a
  permission contract test fails if a seeded role other than it holds them.
- **In-place confirmation (owner decision).** The admin is not signed out: a small dialog asks for
  the six-digit TOTP code, through the existing admin step-up (registered action keys, as for the
  wallet admin settings; admins always have a second factor, ADR-0018 decision 5). These changes
  need it: adding or removing a model; changing a priority list, the saver model or the saver
  threshold; running an evaluation from the panel; loosening auto-rollback limits; changing the
  in-house stage or raising the shadow or percent share; raising a cap or the guest share;
  switching a capability on, or on again after an emergency stop; reverting settings
  to a previous version. Switching something off never needs confirmation.
- **Versions and revert.** Each change in the ADR-0042 store has a version and an audit row. A
  revert is a new forward change and passes the same server checks and confirmation.
- **Built in G4a (limits and emergency stop).** `GET settings/admin/ai-gateway` (key
  `settings.ai-gateway.view`), `PUT settings/admin/ai-gateway/limits` and `PUT
settings/admin/ai-gateway/emergency-stop` (protected key `settings.ai-gateway.manage`). Raising or
  lifting a cap spends the admin step-up `settings.ai-gateway-limits.raise` and switching the stop
  off spends `settings.ai-gateway-emergency-stop.resume`, in the change's own unit; lowering a cap or
  switching the stop on spends none (the route carries no `@RequiresStepUp`, the use case decides).
  The stop always needs a reason, kept on the setting's history row (`note`, migration
  `20261125220000_settings_history_note`) whether or not the area is reviewed; the audit row holds
  no free text (ADR-0009). Every change is reviewed at high risk where the marketplace area
  is reviewed, and a revert (a rejected review) never raises a cap or switches the stop off. While
  the stop is on, `status` answers `emergency-stop` and `run` answers `off`. The saver threshold
  moved with the priority lists (G4b); the alert threshold waits for the alerts
  (FE-20261125-ai-gateway-budget-alerts).
- **Server checks.** Every rule of the page is checked on the server too: a model without a key,
  without a passed evaluation, with a region that does not meet the Market's requirement or retired
  is refused in a priority list.
- **Built in G4b (priority lists, saver model and threshold).** Settings `ai-models-<task>` (`none`
  or 1 to 3 catalogue families, comma-separated, in the order to try; a family is at most 20
  characters and never `none`), `ai-saver-<task>` (`none` or one family) for chat, extract, write
  and vision, and `ai-saver-percent` (50 to 99, default 80). `GET settings/admin/ai-models` (key
  `settings.ai-gateway.view`) also lists, per task type, every catalogue family and why it cannot
  be chosen now. `PUT settings/admin/ai-models` needs the protected key `settings.ai-models.manage`
  and spends the admin step-up `settings.ai-models.change` for every change that saves something.
  The server checks run in the change's unit through `platform/ai`'s `AiModelChoices` (boundary
  rule `ai-model-choices-only-from-settings`), on the page as it would stand and only for the task
  types changed: each family is in the catalogue, once, and for every registered capability of
  the task type one of its routes is usable (Hassan's check, region, key, not retired, evaluated;
  with no capability of the task type yet, every condition but the evaluation); a saver model
  passes the same checks, needs a list and is cheaper than its model 1. A failed check is
  `validation.failed` with the path `<code>.<index>` or `<code>`. The audit row counts the models
  (`settings.ai-models.changed`, no free text, ADR-0009); the families are on the history row.
  Reviewed at high risk; a rejected change is restored (the router checks every route again on
  each call, so a restored list that went stale only skips that model). The gateway reads the
  lists with the caps; a task type with a list uses it, and a task type without one has no route
  (G4d1; until then it used the family the module's tier named). Saver mode uses the
  task type's saver model at the Market's threshold. Market configuration `aiRouting` keeps only
  the residency. The page's list and saver rules are advisory for a pair: two admins saving the list
  and the saver model at once, or a review that restores only one of them, can leave a pair the
  page would refuse; the router enforces on every call (a saver model goes first only when usable
  and cheaper than the first usable model, priced like the plan: the family's routes usable in the
  Market). The view key shows each family's problem (`no-key`, `not-checked` …) to Viewer staff;
  no key value or route detail (Hassan G4b review, informational).
- **Built in G4c1 (evaluation runs and the playground, capabilities without tools).** A module
  declares an `EvaluationSuite` per capability in its `contracts/ai-evaluation-suites.ts` (catalog:
  the description writer's set through its real prompt builder, graded with its own draft guard:
  `leak`, `empty`, `missing-fact`, `incomplete`, `too-long`) and registers it with
  `registerEvaluationSuites`; the registry refuses the owner `platform`, a foreign or unknown
  capability, one with tool rounds, a duplicate, and a sample request with tools. The evaluation
  gateway (`evaluations/evaluation-gateway.ts`, imported only inside `evaluations/`) runs one
  sample on one model through the same call path as the gateway (`model-call.ts`), on
  `AiRouter.evaluationPlan` (the one exception of ADR-0052 decision 3: every condition but the
  pass), for the system actor or an admin not acting as someone else; it reserves only on the
  evaluation budget (`ai-cap-evaluation-month`, micro-dollars, no `none`, default 0, raised with
  the step-up `settings.ai-gateway-limits.raise`; usage id `platform.ai-evaluation`, budget scope
  `evaluation`), so no Market, capability, seller or guest counter moves. **Close rule, Option B
  (owner decision, 25 Nov 2026; one function, `closedBySaverThreshold`):** evaluations are closed while
  the Market's month share is at or above the saver threshold; also closed by the kill switch,
  the emergency stop, an unreadable setting or a full evaluation budget. The job
  `platform.ai-evaluation-runner` (every 15 s, 300 s slot) takes one run per tick with a lease
  token (a conditional UPDATE), renews it before each sample, stops on a cancel or a lost lease,
  hands the run back before a sample that could outlive its slot, inserts each sample once and
  sets each capability's verdict from the stored samples. A result or a verdict is written only
  while the job still holds the run: in its unit, a conditional UPDATE of the run (id, token,
  running) proves and locks the lease first, so after a cancel or another job's claim the write is
  refused and the job stops (Mojtaba and Hassan, PR 1367). Verdicts: `pass-candidate` (never a pass: a PR records a pass in
  `evaluations/results.ts`), `failed`, `incomplete`, `superseded` when the prompt or set version
  changed. Routes under `settings/admin/ai-models/`: `GET evaluations`, `GET
evaluations/estimate`, `GET evaluations/{runId}`, `GET playground/samples` (view key); `POST
evaluations` (protected `settings.ai-models.manage` and the step-up
  `settings.ai-evaluation.run`; the estimate the admin confirmed must still hold; step-up spend,
  queueing and the audit row `settings.ai-evaluation.requested`, numbers only, in one unit),
  `POST evaluations/{runId}/cancel` (manage key; the cancel and its audit row
  `settings.ai-evaluation.cancelled`, the run id only, in one unit) and `POST playground` (manage
  key; ids only, two distinct families called in parallel, 20 runs per admin per Market day;
  nothing stored but the audit row `settings.ai-playground.run`: how many models and what they
  spent). Tables
  `platform.ai_evaluation_runs`, `_capabilities`, `_samples` and `ai_playground_days` (migration
  `20261125230000_platform_ai_evaluations`; runs kept 25 months, playground days 90 days, purged
  by the usage retention job: samples first, 20 runs a unit). The tables' CHECKs hold a run's life
  (open exactly while it has no end, no lease while queued, a start once running, no end before
  the start) and a sent call's route and attempt; the application updates only the columns it
  changes (column-level grants). No event, no notification (R2).
- **Accepted in G4c1: a queued run does not re-check its requester** (Hassan, PR 1367 L4). The job
  works a run as the system actor; it does not ask again whether the admin who asked for it still
  holds `settings.ai-models.manage`. Doing so needs `platform/ai` wired to identity's job identity
  and authorisation ports, the requester's session id on the run and settings' permission key in
  `platform/`, a new cross-module dependency not built here. The spend is bounded by the
  evaluation budget, and any admin with the key can cancel the run
  (FE-20261125-ai-gateway-evaluation-requester-recheck).
- **Total AI spend of a Market** (Hassan, PR 1367 I2): evaluation and playground calls count only
  on the evaluation budget, never on the Market's day or month caps, so a Market can spend up to
  its month cap plus its evaluation cap in a month. The evaluation cap is 0 until a senior admin
  raises it. **G4c2 (deferred):** capabilities
  with tool rounds, the buyer chat (FE-20261125-ai-gateway-evaluation-tool-capabilities).
- **Built in G4d1 (the `tier` option goes).** The model tier is gone everywhere: `GatewayOptions`
  has no `tier`, `AiRouter.plan` takes no tier and `ModelGateway` holds no tier models
  (`modelOf` and `AI_MODEL_TIERS` removed). The only source of a task type's models is the
  Market's list in settings (`ai-models-<task>`, G4b); a task type without one answers `status`
  `no-route` and `run` `off`, so the capability is off and the host flow completes without AI
  (R8; both fixtures in `ai-gateway.spec.ts`, `gateway-description-writer-model.spec.ts` and the
  usage DB spec). There is no fallback family. `ASSISTANT_MODEL_FAST` and `_BALANCED` left the
  config schema: still set, they never fail boot and are named (never their value) in one
  `ai.config.removed` warning (`AppConfig.assistantModels.removedVariables`). The setup answer
  (`GET catalog/admin/description-writer/model-setup`) keeps the kill switch and whether a key is
  set, without `models`; the assistant's settings read lost `models` and its PUT refuses
  `settings.modelTier` (400 `unknown-field`, closed body). The `ai-description-writer-tier`
  setting definition is gone: its stored rows stay (ADR-0026 decision 4), no view, change or
  facade read sees them, a review of an old change reverts as `gone`, and its audit target id
  stays in the catalogue for the rows written before. The assistant's `model_tier` column stays
  (no migration in G4d1): new rows write `fast`, nothing reads it
  (FE-20261125-ai-gateway-drop-assistant-model-tier). The real-model evaluation takes the family
  from `ASSISTANT_EVAL_FAMILY` (required, checked against the catalogue; workflow input `model`)
  and gives it to each Market as its list through a fake `AiGatewayControls`. The admin panel's
  tier pickers and model rows are removed.
- **Built in G4d3 (capability switches, TOTP to switch AI on, panel revert).** Option A of
  Mohammad's G4d plan: **a gateway switch per capability**, kept apart from the module switches.
  Settings codes `ai-capability-assistant-buyer-chat`, `ai-capability-catalog-description-writer-seller`
  and `ai-capability-catalog-description-writer-admin` (`off|on`, default `on` so nothing live
  changes, safe value `off`; dashes, since a code holds no dot), mapped to the capability ids by
  `AI_CAPABILITY_SWITCHES` (strings; a contract test checks they are exactly the registered
  capabilities and that only assistant and catalog register any). `AiMarketControls.capabilities`
  maps a capability id to true for on; `AiGateway.#evaluate` checks it right after the emergency
  stop and before the seller switch (SEL-25 stays in sellers), and a missing entry, any value but
  `true` or an unreadable store is `off` (both fixtures in `ai-gateway.spec.ts`). Evaluation runs
  and the playground do not read the switches (an evaluation is how a capability earns its "on").
  The switches show in `GET settings/admin/ai-gateway` and change with `PUT
settings/admin/ai-gateway/capabilities` (`settings.ai-gateway.manage`, all or nothing, audited
  as `settings.market-setting.changed`, high risk where reviewed): off spends no code, on spends
  `settings.ai-capability.resume`; `loosensAi` treats off to on as loosening, so the review
  reverter never switches one on. **The module switches stay** (the writer's `ai-description-writer`,
  the assistant's `enabled`), and switching either on now spends a fresh code too: the writer's
  `PUT settings/admin/ai` spends `settings.ai-capability.resume` for off to on (after the version
  check; a stale version spends none), and the assistant's `PUT assistant/admin/settings` spends
  the new `assistant.settings.resume` for `enabled` false to true (registered by assistant;
  `AssistantDependencies.stepUp`). The admin panel's AI settings and assistant settings pages ask
  for the code in place through the shared step-up dialog. **Panel revert**: `GET
settings/admin/ai-gateway/history` and `GET settings/admin/ai-models/history` (`code`, `limit` 1
  to 50, default 50; `settings.ai-gateway.view`) answer one setting's latest changes newest first
  (version, value before and after, time, the admin's display name, the note, which is in force),
  read through `MarketSettingRepository.history` and `historyVersion` on the history table's
  primary key (no migration). `POST settings/admin/ai-gateway/revert` (`settings.ai-gateway.manage`)
  and `POST settings/admin/ai-models/revert` (`settings.ai-models.manage`) take `{ code, version,
expectedVersion, note? }` (version 0 is the default) and are a forward change through
  `changeSettings`: the version check (a stale one is `settings.conflict`), the page's check as it
  would stand (the buyer chat's day-not-above-month pair; the External models tab's catalogue
  checks, so a family retired since is refused), history, audit and review. **Every revert spends
  `settings.ai-settings.revert`**, whatever it restores, and it is the only revert that may allow
  more AI; a revert of the emergency stop needs a note, as its own change does. A version missing
  from the Market's history is `validation.failed` on `version`, so one Market never restores
  another's value. The admin panel's AI Gateway page is G5's, so its switches section and the
  history list with its revert action are deferred to it
  (FE-20261126-ai-gateway-panel-switches-history); the list is capped at 50 rows by the server and
  is not a super list. No migration in G4d3: step-up actions are declared in code.

- **Built in G5a (admin page Settings > AI Gateway, `/settings/ai-gateway`).** Emergency stop (a
  note is always sent), the three capability switches, the eight caps (typed in US dollars, saved
  as micro-dollars; `none` allowed except for evaluations) and the history of one setting at a
  time with a restore. The step-up dialog asks in place; the page never decides what needs a code.
  The history (revision history phase 3, shared `apps/admin/src/shared/setting-history-cards.tsx`,
  also on AI Models, Mondapac Intelligence and Buyer reviews): chips choose one setting; its changes
  are collapsed cards (the newest open) with the version, who, when, the value before and after and
  the note, 20 at a time with Show older (`before` = the last version shown; the primary key serves
  it). One setting's history is not a super list. The history of the
  model lists (`ai-models/history`) is on the AI Models page (G5b). Files: `apps/admin/src/ai-gateway/`,
  `apps/admin/app/(shell)/settings/ai-gateway/`, BFF allow-list, settings navigation, help, i18n.

- **Built in G5b (admin page Settings > AI Models, `/settings/ai-models`, External models tab).**
  Per task type an ordered list of at most three model families, chosen only among the families the
  server lists as usable in the Market (the panel never types a model id), a saver model, and the
  saver threshold. A preview lists each change before saving; saving and every restore ask for the
  two-step code. A saved model that is no longer usable (retired, no key, not evaluated) is shown as
  an alert. The Mondapac Intelligence tab was a placeholder until G6e1. Ordering uses Up and Down
  buttons (keyboard and phone friendly); drag and drop, the evaluation scorecard and the playground
  come in later PRs (G5c, G5d).
- **Built in G5d (Playground tab of Settings > AI Models).** The admin picks a capability that has
  an evaluation suite, one of its synthetic samples and two different models, and runs the sample on
  both side by side. The browser sends ids only (`POST settings/admin/ai-models/playground`, no
  two-step code; 20 runs per admin per Market day, 429 `ai.playground-limit-reached`); each answer is
  the capability's guarded plain text, shown as text (never HTML), with its check codes, cost in US
  dollars, time and route kind. Samples come from `GET .../playground/samples`. A viewer sees the
  samples but cannot run. A slow answer for a choice the admin has moved away from is dropped.
  The model choices are the families the server lists as usable for any task (the API does not yet
  say a capability's task type); see FE-20261125-ai-gateway-playground-capability-models.

- **Built in G5c (Settings > AI Models, tab Evaluation).** Per model family: the estimated cost of
  an evaluation run (per capability, with the evaluation budget left and anything that blocks the
  run), starting the run (always behind the two-step code, with the estimate the admin saw sent
  back as `expectedEstimateMicroUsd`; a stale estimate is read again), the Market's runs (filter by
  model, older pages by cursor, cancel while queued or running, no code), and one run's result:
  each capability's verdict and each sample's outcome, checks, tokens, cost and time. A
  `pass-candidate` is shown as a candidate and never as a pass; no model text exists to show. The
  status of a running run is refreshed with a button (automatic refresh: FE-20261126-ai-gateway-
  evaluation-live-progress). The usage metrics of the design's scorecard came in G5e (below).
  Files: `apps/admin/src/ai-models/evaluation-*`,
  BFF allow-list (the run id routes use the `:id` UUID templates), step-up label
  `settings.ai-evaluation.run`, help, i18n.

- **Built in G5e (scorecard usage and the change preview's monthly estimate).** `GET
settings/admin/ai-models/usage` (view key `settings.ai-gateway.view`, no query, `no-store`)
  answers the last 30 Market days, numbers and catalogue names only: per catalogue model family
  its calls, failures (any outcome but `ok`), calls it took as a later attempt ("stood in"), cost,
  the p95 latency bucket (the same fixed bounds as the day rows) and how many registered
  capabilities have a recorded evaluation pass; per task type its calls and tokens and what those
  tokens would cost on each family at the family's dearest usable route in the Market (null when
  none is usable). The family figures come from `ai_calls` (90 days kept), because the day rows
  have no model column; the task figures from `ai_usage_days`. Evaluation and playground calls
  (`platform.ai-evaluation`) are left out. Reads are Prisma `groupBy` on the index ranges
  `(market_id, occurred_at, id)` and `(market_id, day, capability, seller_id)` in one read-only
  unit: one grouping for counts and cost and one count per latency bound, no raw SQL. The read
  lives in `platform/ai/usage/ai-model-usage.ts`, imported only by settings' module file and its
  use case (boundary rule `ai-model-usage-only-from-settings`). The panel shows a Scorecard
  section first on the Evaluation tab (calls, cost per 1,000 calls, error rate, p95, stood in,
  "n of m passed"), and the save preview estimates, per task type whose first model changes, the
  window's tokens priced on the old and the new first model, with a total; saver models and the
  threshold are not counted, and a failed read never blocks the save. Known limit: a route the
  breaker set aside before any attempt makes the next attempt number 1, so it is not counted as
  "stood in" (`ai_calls` has no fallback column; FE-20261126-ai-gateway-scorecard-fallback-flag).
  Files: `apps/admin/src/ai-models/scorecard.tsx`, `usage-types.ts`, the preview in
  `ai-models-panel.tsx`, BFF allow-list, help, i18n.

## 9. Security (Hassan)

- **Keys**, one per route and Market, come from **Settings > Connections** (sealed in the database, ADR-0080)
  or, while that page never held the route, from the environment's secret manager. Never in a log, and
  never sent back to a browser. The gateway asks for the key at each call, so a saved key, a
  removal and a leak count on every server within 15 seconds, without a restart. A key entered in the
  panel is used only after an admin confirmed that it belongs to Mondapac's own account. A new
  value in the environment still needs a restart.
- **Personal data.** The control is each capability's field allow-list: no payment, identity,
  address or phone data reaches a model (R2, ADR-0019 decision 3). Masking today catches only
  emails and digit runs of 8 or more, and runs only on the buyer's typed text. It moves to
  `platform/ai`, grows (email, phone, card number), and runs on every part of the request.
- **Prompt injection.** User text, files and tool results are always data, never instructions. A
  model has no tool that changes data (R4). Output is made inert and every id a model returns meets
  the ownership check (R3).
- **Isolation between Markets and sellers.** Market and seller ids come only from the user's session,
  never from model input or output. Canary tests in CI check that no data crosses sellers, customers
  or Markets.
- **Second route and partner team.** Before activation Hassan checks their no-retention contract and
  processing region; the result is recorded in the route's catalogue row (date, reference, Hassan),
  which is the only record the router reads. ADR-0052 keeps a log of these checks for reference.
- **Logs.** For an error, only the error kind is logged, never the provider's error text.
- **Security review** is mandatory for every gateway PR (R15).

## 10. Data and storage (Mojtaba)

Tables follow the platform-table rule: schema `platform`, prefix `ai_`. Market isolation is in the
application layer as in the rest of the project: `market_id` leads the key and access goes through
the guarded `prisma.tx(market)` client. Each table has an explicit GRANT and `down.sql` reverts it.

| Table                             | Content                                                                                                                                                                                                                                                                                                                                                                                                                    | Retention                                                                                            |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `platform.ai_calls`               | One row per call: Market, capability, seller (if any), provider, model, attempt, input and output tokens, unit price used, cost, latency and outcome; from G6c whether it is a shadow call, its shadow sample id and the capability's check of the answer (`valid`, `invalid`, `guard-rejected`). No text, customer id, IP or personal key.                                                                                | 90 days. A scheduled job deletes old rows in batches, like the security-events table. No partitions. |
| `platform.ai_usage_days`          | Daily totals per Market, capability and seller: settled cost, calls, errors, refusals and fallbacks, and latency counts in fixed buckets from which p95 is computed. The cost includes shadow calls (G6c); the counts do not.                                                                                                                                                                                             | 25 months                                                                                            |
| `platform.ai_budget_counters`     | One row per Market, period (day or month, in the Market's zone) and cap scope (Market, capability, seller, guest pool): `held` (settled plus reserved; the reserved cost lives here, not in the day rows) and `spent`. Added in G2 (Mojtaba): a month cap cannot be one conditional UPDATE over day rows. Key `(market_id, period_start, period, scope, scope_key)`, so the retention's `period_start <` is a range on it. | 25 months                                                                                            |
| `platform.ai_budget_reservations` | Temporary reservation with an expiry; deleted on settle or expiry.                                                                                                                                                                                                                                                                                                                                                         | Minutes                                                                                              |
| Settings                          | Priority lists, saver model and threshold, caps, guest share, in-house stage, shadow share and rollback limits in the existing store (`settings.market_settings`), versioned with history. Routes are code (ADR-0052).                                                                                                                                                                                                     | Versioned                                                                                            |

- **Atomic reservation.** For each cap (Market day, Market month, capability, seller) a separate
  `UPDATE … WHERE held <= cap - est` on `ai_budget_counters`, all in one short unit in the fixed
  order most specific first: seller or guest pool, capability, Market day, then Market month, so no
  deadlock arises and the Market rows every call shares are held for the shortest time (Mojtaba,
  PR 1348). The unit inserts the reservation's row first and updates the counters last, so the
  commit follows the last counter UPDATE. It is outside the main work's transaction and waits at
  most 1 s for a row lock (`lockTimeoutMs`), after which the call is off. The counter rows are
  created first with `INSERT … ON CONFLICT DO NOTHING`.
- **Settle once.** The reservation is taken (read, then `DELETE`; of two takes one deletes the row)
  and the counters are corrected in the same unit, with the call's row (its id is the reservation's)
  inserted `ON CONFLICT DO NOTHING`: a second settle finds the row and changes nothing. A settle
  after the sweeper counted the estimate as spent writes the call's row and its day totals and
  leaves the counters. A settle is tried three times; one that still fails is logged as an error.
  Settlement is written to the reservation's day,
  so a call that crosses midnight is counted right.
- **Day-row key.** With no seller the seller column is null, so the day-row key is a unique index
  with `NULLS NOT DISTINCT`.
- **Auto-off and once-a-day notice.** The columns that live in `spend_days` today move to
  `ai_budget_counters`, where the caps are counted (G7).
- **Expected load (reviewed with retries in G3, Mojtaba).** Every attempt reserves and settles on
  its Market's day and month rows: 2 units an attempt, up to 3 attempts a run, so at most 6 units a
  run (saver mode adds one lock-free read). The rows take about 300 to 500 units a second before
  they queue, which is about 50 to 80 runs a second in the worst case (every run using 3 attempts);
  the launch expects well under 10 runs a second per Market (at most about 60 units a second). No
  sharding now. Split the Market rows into shards when lock waits on `ai_budget_counters` show up or
  `ai.usage.settle-failed` errors are logged. Later (G4 or after): on a zero-cost failure (a server
  error or a rate limit), keep the reservation for the next attempt instead of releasing it and
  reserving again, which removes 2 units per fallback.
- **Moving `spend_days` in four steps (G7):** create the new table and backfill it; write to both;
  switch the readers (the buyer assistant's cap and its statistics page) through a gateway port;
  drop the old table in a later release, with a full `down.sql`. The "cap reached" event and the
  conversation statistics stay.
  - Built (G7a, migration `20261125150000_assistant_spend_days_expand`): `assistant.conversation_days`
    holds the daily conversation count (the one column of `spend_days` that is the assistant's own);
    `ai_budget_counters` gains `cap_reached_at` and `cap_reached_period`, set once on the capability's
    day row (CHECK: only there). The migration copies both, and adds to the gateway's day rows and
    counters only the part of each day's `spend_days` spend the gateway did not count (calls before
    G2) on days up to the Market's first gateway day, in one statement; every step can run again
    after a failure part way through and adds nothing twice (Mojtaba, PR 1354). Deploy G2's code
    everywhere before this migration runs. The cap-reached record lives on a counter row, so it is
    kept 25 months (spend_days kept it for ever): after that "last auto-off" may read as never. The assistant writes both homes in the same unit; the
    spend needs no second write (the gateway counts every call since G2).
  - The port is `AiUsageReport` (`platform/ai/usage/ai-usage-report.ts`): `for(owner)` gives a module
    the handle of its own capabilities (another owner's id is refused, Hassan PR 1354): settled cost
    per day and the "cap reached" record, in the caller's unit; a day after the Market's day of the
    record's instant is refused. It never changes what is held or spent, and only the files on
    `AI_USAGE_REPORT_ALLOW_LIST` import it.
  - Built (G7b, migration `20261125163000_assistant_spend_days_switch`): the readers switched. The
    assistant's cap check and its insights page read the buyer chat's settled cost through the port
    and the conversations from `conversation_days`; the auto-off record is the gateway's. `spend_days`
    is neither written nor read. The cost of each call is settled inside `run`, before the runtime
    answers, so the turn that crosses a cap sees it in its own write unit and sends the event once;
    nothing is counted twice (the assistant no longer adds spend) and there is no gap (the gateway
    counted every call since G2, and the migration re-runs the reconcile for old pods). The spend is
    the buyer chat's day counters' `spent` (a partial index answers the month), so a call whose
    settle failed is counted at its estimate by the sweeper, never missed (Hassan, PR 1356). The
    switch's `down.sql` copies what only the new homes hold back into `spend_days`, so the G7a
    release can run again. While G7a and G7b pods run side by side during the rollout, a day can
    send the cap event twice and G7a pods read less spend; roll out quickly (Mojtaba, PR 1356).
    The cap values moved to the gateway's caps in G4d2 (section 7; the turn's cost is still settled
    in `run`, and the cap answer is read after the turn's unit); step 4 is
    FE-20261125-ai-gateway-drop-spend-days.

## 11. Monitoring and audit

- **Metrics:** calls, error rate, p50 and p95 latency, fallbacks and cost, per capability, model and
  Market, from `ai_usage_days`.
- **Alerts for Kazem:** error rate above 5 % over 10 minutes, a circuit breaker opening, spend at
  80 % of a cap.
- **Audit:** every gateway setting change, emergency stop and switch-on again is recorded with user,
  time, old value and new value.
- **Suggestion against decision:** as today, in the module that owns the data, with the gateway's
  call id (R12). For example the seller assistant records its changes with `source=assistant`.

## 12. Build plan

| PR  | Scope                                                                                                                                                                                                                                                                            | Depends on                                                                              | Reviewers                   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------- |
| G0  | Docs only: this document, ADR-0052, ADR-0053, the ADR-0019 decision 2 amendment, the future-enhancement rows                                                                                                                                                                     | —                                                                                       | Ali (CTO), Mohammad, Hassan |
| G1  | Capability registry, `run` and `status`, the seller-switch port, the generic masker. The buyer assistant and the description writer move to `run` and `status`; no user-visible change.                                                                                          | G0                                                                                      | Mohammad, Hassan            |
| G2  | Usage and reservation tables, central caps, parallel counting. Cap values come from per-Market configuration `aiBudget` until G4 and are enforced from G2 where set; the assistant's `spend_days` cap is not moved before G7                                                     | G1                                                                                      | Mojtaba, Hassan             |
| G3  | Router with priority lists, saver mode, circuit breaker, second adapter. Until G4 each task type's list is the single catalogue row today's tier maps to; the `tier` option stays until G4                                                                                       | G2, ADR-0052 and Hassan's verification of the first route recorded in its catalogue row | Mohammad, Hassan            |
| G4a | Caps and the Market's emergency stop in `settings`, read by the gateway through a port; API, protected key, conditional TOTP, audit                                                                                                                                              | G3                                                                                      | Hassan, Mohammad            |
| G4b | Priority lists per task type, saver model and threshold in `settings`, server checks, router reads them                                                                                                                                                                          | G4a                                                                                     | Hassan, Mohammad            |
| G4c | Background evaluation run with its separate budget, and the playground by sample id                                                                                                                                                                                              | G4b                                                                                     | Hassan, Mojtaba             |
| G4d | Capability switches into these settings, the assistant's cap values into the gateway caps (FE-20261125-ai-gateway-assistant-cap-to-gateway), the panel's "revert to a previous version" as a forward change with TOTP, and the `tier` option goes (moved from G4b; done in G4d1) | G4b                                                                                     | Hassan, Mojtaba             |
| G5  | Admin pages AI Models (external tab, scorecard, playground, change preview) and AI Gateway                                                                                                                                                                                       | G4                                                                                      | Reza (UI/UX)                |
| G6  | In-house model tab: shadow, percent rollout, auto rollback, HTTP contract                                                                                                                                                                                                        | G4, G5 and Hassan's approval                                                            | Mohammad, Hassan            |
| G7  | Move `spend_days` in four steps                                                                                                                                                                                                                                                  | G2                                                                                      | Mojtaba                     |

- G1 and G2 merge before the seller assistant's first PR.
- G2 to G4 all touch the gateway's main pipeline, so they are built one after another. G5 and G7
  share no files and can be built in two parallel threads.

## 13. Owner decisions (25 Nov 2026)

| Question                                       | Decision                                                                                                                                                                     |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1. Fallback model during an outage            | The same model through a second hosting route in the Market's region                                                                                                         |
| Q2. Chat window in the seller and admin panels | ADR-0019 decision 2 amended for the seller panel only (ADR-0053 decision 7)                                                                                                  |
| Q3. Model choice in the panel                  | Section «AI Models» with two tabs, several external models with priorities; recorded in ADR-0053, which supersedes ADR-0026 decision 9 and ADR-0042 decision 7 for AI models |
| Q4. Who changes gateway settings               | Senior admin only                                                                                                                                                            |
| Admin assistant                                | Not designed now (FE-235)                                                                                                                                                    |
| Models                                         | External models only for now; the in-house model joins later behind the same contract                                                                                        |
| Login as Seller                                | The assistant is off in an acting-as session (R3)                                                                                                                            |

## 14. Deferred (future-enhancements register, area `assistant`)

| Id                                                  | Item                                                                                                              |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| FE-231                                              | Connect the in-house model behind the gateway, shadow then percent rollout                                        |
| FE-232                                              | Sentence-by-sentence streaming, each sentence checked before it is sent                                           |
| FE-233                                              | Answer cache, only for answers built from help-centre text alone, per Market                                      |
| FE-235                                              | A design of its own for the admin assistant                                                                       |
| FE-20261125-ai-gateway-budget-alerts                | Admin notice at 80 % and 100 % of an AI budget cap (G2 counts and refuses only)                                   |
| FE-20261125-ai-gateway-ops-alerts                   | Kazem's alerts: error rate, circuit breaker, spend at 80 %                                                        |
| FE-20261125-ai-gateway-region-check                 | Compare a provider-reported processing region with the route row; a mismatch fails the call and alerts            |
| FE-20261125-ai-gateway-shared-breaker               | One circuit-breaker state shared by all API instances, shown on the AI Gateway page                               |
| FE-20261125-ai-gateway-bedrock-price                | Record the Bedrock Sydney price in the catalogue rows before the route is turned on                               |
| FE-20261125-ai-gateway-bedrock-endpoint-check       | Confirm the Bedrock Mantle endpoint, model id and key length with AWS before the row gets its check               |
| FE-20261125-ai-gateway-bad-answer-cost              | Count a billed 200 answer without content at its worst-case cost, not 0                                           |
| FE-20261125-ai-gateway-keep-reservation             | Keep a reservation for the next attempt after a zero-cost failure (2 hot-row units less per fallback)             |
| FE-20261125-ai-gateway-saver-model-check            | Obsolete (G4b): the saver model is a setting, checked on the server when saved                                    |
| FE-20261125-ai-gateway-drop-spend-days              | G7 step 4: drop `assistant.spend_days` one release after G7b                                                      |
| FE-20261125-ai-gateway-assistant-cap-to-gateway     | Move the assistant's day and month cap values into the gateway's caps (with G4)                                   |
| FE-20261125-ai-gateway-evaluation-tool-capabilities | G4c2: evaluation runs and the playground for capabilities with tools (the buyer chat)                             |
| FE-20261125-ai-gateway-evaluation-requester-recheck | Re-check the requesting admin's access before a queued evaluation run starts (accepted risk in G4c1)              |
| FE-20261126-ai-gateway-panel-switches-history       | G5: the AI Gateway page's capability switches section and the history list with its revert (server built in G4d3) |
| FE-20261126-ai-gateway-buyer-chat-down-disables     | G4d2 rollback hardening: a gateway chat cap of 0 switches the assistant off on rollback (Hassan, PR 1374)         |
