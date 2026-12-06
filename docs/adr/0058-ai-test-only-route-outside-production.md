# ADR-0058: A Test-Only AI Route Outside Production

**Status:** Proposed — 2026-12-06, on the project owner's decision of 6 Dec 2026 (thread "switch on
every AI assistant with Claude": "for testing use Anthropic's API for now; at operational launch
run on Claude through Bedrock Sydney"). Reviewers: Hassan (security-tester), Ali (cto), Mohammad
(software-architect).
**Amends:** ADR-0052 decision 3 (adds a second, narrow exception to the usable-route conditions)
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
   no-retention and no-training check, and the Market's residency region. Every other condition
   stays: the server key of the Market, the retirement day, and the evaluation gate (`plan` still
   needs a recorded pass; only an evaluation or playground run may go without one, as before).
3. Only synthetic or operational-test data may reach a test-only route: the local operational test
   environment and the real-model evaluation workflow, never customer data. The API logs
   `ai.config.test-routes` once at boot while the setting is on.
4. The evaluation workflow sets `AI_TEST_ROUTES=anthropic-api` when it runs on
   `ASSISTANT_EVAL_MODEL_API_KEY`. A pass is bound to provider, model and prompt version
   (ADR-0052 decision 3), not to the route, so it also makes the Bedrock rows usable once their
   check is recorded. Before AU goes live the evaluation is run again on the Bedrock route and its
   pass recorded (Hassan), so production never rests on a pass measured only elsewhere.
5. Production is unchanged: AU keeps `dataResidency: in-market-region` and Bedrock Sydney as its
   only route; the `anthropic-api` rows keep `region: null` and `dataTerms: null`.

## Consequences
- Claude can be evaluated and tried on a laptop or test stack before the AWS account exists.
- A mistaken `AI_TEST_ROUTES` on a production stack fails boot instead of sending customer data
  outside Australia.
- A test stack holding real customer data would break decision 3; the operational test data is
  synthetic by design, and a stack copied from production must not set the variable.

## Alternatives considered
- Change AU to `dataResidency: none`: rejected, it would also open production.
- Record a `dataTerms` check for Anthropic's own API: rejected, the default 30-day retention does
  not meet ADR-0019 decision 3 without a separate zero-retention agreement.
- Wait for the AWS evidence: rejected by the owner (testing should start now).
