/** @type {import('jest').Config} */
module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  moduleFileExtensions: ['js', 'json', 'ts'],
  testRegex: '.*\\.spec\\.ts$',
  transform: { '^.+\\.(t|j)s$': 'ts-jest' },
  moduleNameMapper: {
    // The shared CSV rules (catalog design 14b), from source in tests as the kernel is.
    '^@mondapac/platform-import$': '<rootDir>/../../packages/platform-import/src/index.ts',
    // The translation checks and key manifest rules (language module phase 5), from source.
    // The manifest the build writes is read from the source tree in tests (no build step).
    '^@mondapac/translation-kit/manifest$':
      '<rootDir>/../../packages/translation-kit/src/manifest.source-tree.ts',
    '^@mondapac/translation-kit$': '<rootDir>/../../packages/translation-kit/src/index.ts',
    '^@mondapac/shared-kernel$': '<rootDir>/../../packages/shared-kernel/src/index.ts',
    // Fakes and builders (platform-foundations 8.1). Both entries map to the kernel's sources,
    // so tests load one copy of the kernel, as the built API loads one copy of its dist/.
    '^@mondapac/shared-kernel/testing$': '<rootDir>/../../packages/shared-kernel/src/testing.ts',
    // The actor and call-context constructors (identity slice 1c): platform entry adapters only.
    '^@mondapac/shared-kernel/contexts$': '<rootDir>/../../packages/shared-kernel/src/contexts.ts',
    // The authenticated-actor constructor (identity slice 2): identity's Authenticator only.
    '^@mondapac/shared-kernel/authenticated-actor$':
      '<rootDir>/../../packages/shared-kernel/src/authenticated-actor.ts',
  },
  collectCoverageFrom: ['src/**/*.ts'],
  coverageDirectory: './coverage',
  // In CI, also report each failed test as a GitHub annotation, so the failing test can be read
  // from the check run without downloading the whole job log.
  reporters: process.env.GITHUB_ACTIONS ? ['default', 'github-actions'] : ['default'],
  // Shared CI runners are slower and noisier than a laptop: on the Node minimum leg single HTTP
  // specs went over Jest's 5 s default now and then. CI gets more time; locally the default stays,
  // so a test that really got slow still shows up there.
  ...(process.env.GITHUB_ACTIONS ? { testTimeout: 30_000 } : {}),
  // A worker keeps every spec file it ran in memory until V8 aborts it ("Jest worker ran out of
  // memory"), which fails a whole spec file with no test annotation: test/authz/use-cases.spec.ts
  // (one TypeScript program over src/, about 500 MB alone) crashed that way on main (c0683eb,
  // Node .nvmrc leg). Restart a worker between spec files once it holds more than 1 GB, as the
  // database tests already do (jest.db.config.cjs).
  workerIdleMemoryLimit: '1GB',
};
