// The real-model evaluations (test/eval/, ADR-0019 decision 9): the buyer assistant's and the
// description writer's. They call the provider, so they are never part of `pnpm test` or
// `pnpm verify` (those match *.spec.ts only): run one on demand with
// `pnpm --filter @mondapac/api eval:assistant`, `eval:writer` or `eval:list-photo` (which also needs LIST_PHOTO_EVAL_DIR), ASSISTANT_MODEL_API_KEY,
// ASSISTANT_EVAL_ROUTE and ASSISTANT_EVAL_FAMILY. One case at a time, so the provider sees no burst.
const base = require('./jest.config.cjs');

/** @type {import('jest').Config} */
module.exports = {
  ...base,
  testRegex: 'test/eval/.*\\.eval\\.ts$',
  testTimeout: 120_000,
  maxWorkers: 1,
};
