# ADR-0058: A Test-Only AI Route Outside Production

**Status:** Accepted — 2026-12-07 (the project owner accepted the text on 7 Dec 2026; Hassan
(security-tester) approved on 6 Dec 2026, Ali (cto) approved with wording changes, applied), on the
project owner's decision of 6 Dec 2026 (thread "switch on every AI assistant with Claude": "for
testing use Anthropic's API for now; at operational launch run on Claude through Bedrock Sydney").
Reviewers: Hassan (security-tester), Ali (cto), Mohammad
(software-architect).
**Amends:** ADR-0052 decision 3 (adds a second, narrow exception to the usable-route conditions);
ADR-0019 decision 3 and R7 (a test-only exception to "data goes to an external AI service only
under a no-retention, no-training contract, within the Market's residency requirement", approved by
the owner on 6 Dec 2026, for synthetic and operational-test data only, never on a production stack)
**Relates to:** ADR-0019 R7 and decision 9; ADR-0052 decisions 3 to 5; ADR-0053;
`docs/design/domain/platform-ai.md` section 6; runbook
`docs/security/runbooks/ai-bedrock-sydney-route.md`

## Context
In the AU Market the only usable route is Amazon Bedrock in Sydney (owner decision, 25 Nov 2026):
Anthropic's own API records no processing region in Australia (its inference geographies are
`global` and `us`) and keeps API data up to 30 days by default, so its catalogue rows carry
`region: null` and `dataTerms: null` and ADR-0052 decision 3 keeps them unusable in AU, for the
real-model evaluation too. The AWS account and its evidence (E1 to E6) are not ready, so no Claude
capability can be tried at all. The owner wants to test with Anthropic's own API now and keep
Bedrock Sydney as the production route.

## Decision
1. A stack may name **test-only route kinds** in `AI_TEST_ROUTES`. The only accepted value is
   `anthropic-api`. The variable is refused at boot unless `NODE_ENV` is explicitly `development`
   or `test`, so a production stack can never set it (same rule as `CATALOG_SEED_JOBS_OFF`).
2. On a test-only route a row skips two conditions of ADR-0052 decision 3: the recorded
   no-retention and no-training check, and the residency condition as a whole (whatever the
   Market's `aiRouting` says, including a Market with none, with a value other than
   `in-market-region`, or a row with no region). Every other condition
   stays: the server key of the Market, the retirement day, and the evaluation gate (`plan` still
   needs a recorded pass; only an evaluation or playground run may go without one, as before).
3. Only synthetic or operational-test data may reach a test-only route: the local operational test
   environment and the real-model evaluation workflow, never customer data. The API logs
   `ai.config.test-routes` once at boot while the setting is on.
4. The evaluation workflow has a required `route` input and exports only that route's key; it
   sets `AI_TEST_ROUTES=anthropic-api` only when the route is `anthropic-api`. A recorded pass
   names the route it was measured on (`measuredOn`). A pass still holds on each route of its
   family (owner decision Q1), with one limit enforced by the router: a pass measured on a route
   whose rows have no recorded contract check counts only on a stack where that route is
   test-only. So a pass measured on Anthropic's API opens nothing in production; before AU goes
   live the evaluation is run again on the Bedrock route and that pass is recorded (Hassan, runbook
   step 4).
5. Production is unchanged: AU keeps `dataResidency: in-market-region` and Bedrock Sydney as its
   only route; the `anthropic-api` rows keep `region: null` and `dataTerms: null`. The router reads
   a route's check as it is now, so recording a check on the `anthropic-api` rows needs a new ADR
   that also decides the status of the passes already measured there (Ali, Hassan, 6 Dec 2026).

## Consequences
- Claude can be evaluated and tried on a laptop or test stack before the AWS account exists.
- A mistaken `AI_TEST_ROUTES` on a production stack fails boot instead of sending customer data
  outside Australia.
- Procedural rules this ADR relies on (not enforced in code): a development or test stack never
  holds real customer data, and a stack copied from production never sets `AI_TEST_ROUTES`. A
  stronger guard (refusing the variable when the database is marked as an operational copy) is
  left to Hassan and Ali to decide; it is not required by this ADR.
- `measuredOn` in `results.ts` is written by hand in a PR: the reviewer of that PR checks that it
  matches the `route` in the linked run's report (Hassan, Ali, 6 Dec 2026).

## Alternatives considered
- Change AU to `dataResidency: none`: rejected, it would also open production.
- Record a `dataTerms` check for Anthropic's own API: rejected, the default 30-day retention does
  not meet ADR-0019 decision 3 without a separate zero-retention agreement.
- Wait for the AWS evidence: rejected by the owner (testing should start now).
