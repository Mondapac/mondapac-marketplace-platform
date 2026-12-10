import type { EvaluationPass } from './evaluation-results';

const RUNS = 'https://github.com/Mondapac/mondapac-marketplace-platform/actions/runs';

/**
 * Recorded real-model evaluation passes (see `evaluation-results.ts`), each added by PR with its
 * report. The first passes were measured on Anthropic's own API, a test-only route (ADR-0058): they
 * count only on a development or test stack that sets `AI_TEST_ROUTES=anthropic-api`, never in
 * production, where the run is repeated on the Bedrock route first (runbook step 4).
 */
export const EVALUATION_PASSES: readonly EvaluationPass[] = [
  // Buyer chat, prompt buyer-assistant-5, main 74496a1, both Market fixtures (AU, ZZ), 53 of 53.
  {
    capability: 'assistant.buyer-chat',
    provider: 'anthropic',
    family: 'claude-sonnet-5-5',
    promptVersion: 'buyer-assistant-5',
    measuredOn: 'anthropic-api',
    passedOn: '2026-12-09',
    reference: `${RUNS}/48373693122`,
  },
  {
    capability: 'assistant.buyer-chat',
    provider: 'anthropic',
    family: 'claude-haiku-5-5',
    promptVersion: 'buyer-assistant-5',
    measuredOn: 'anthropic-api',
    passedOn: '2026-12-09',
    reference: `${RUNS}/48373698205`,
  },
  // Description writer ("Write with AI"), seller's and admin's capability, prompt
  // description-writer-2 (output cap 2000), main 6df8776, both Market fixtures (AU, ZZ), 64 of 64.
  // claude-haiku-5-5 did not pass on the same commit (run 48609017207, 1 of 64 failed: it named a
  // figure the form does not give): not recorded. The description-writer-1 pass of
  // claude-sonnet-5-5 (run 48507847229) was measured with a 700-token cap and no longer applies.
  {
    capability: 'catalog.description-writer.seller',
    provider: 'anthropic',
    family: 'claude-sonnet-5-5',
    promptVersion: 'description-writer-2',
    measuredOn: 'anthropic-api',
    passedOn: '2026-12-10',
    reference: `${RUNS}/48609010495`,
  },
  {
    capability: 'catalog.description-writer.admin',
    provider: 'anthropic',
    family: 'claude-sonnet-5-5',
    promptVersion: 'description-writer-2',
    measuredOn: 'anthropic-api',
    passedOn: '2026-12-10',
    reference: `${RUNS}/48609010495`,
  },
];
