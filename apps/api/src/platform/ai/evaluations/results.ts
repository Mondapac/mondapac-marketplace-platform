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
  // Description writer ("Write with AI"): claude-sonnet-5-5 passed description-writer-1 (run
  // 48507847229, 64 of 64) with a 700-token output cap. description-writer-2 raised the cap, so that
  // pass no longer applies and was taken out; both models are evaluated again on version 2.
];
