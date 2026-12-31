// The outside copy of the audit chain on a real S3 server (test/anchor/): what a mock cannot prove
// (the refused second write, version listings, a locked version that cannot be deleted, the rights
// of the two credentials). Needs `docker compose up -d --wait anchor-store`; run it with
// `pnpm test:anchor`. Not part of `pnpm test`, which needs no service.
const base = require('./jest.config.cjs');

/** @type {import('jest').Config} */
module.exports = {
  ...base,
  testRegex: 'test/anchor/.*\\.anchor-spec\\.ts$',
  // The first write waits a few seconds until the fresh server has elected itself.
  testTimeout: 60_000,
};
