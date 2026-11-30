import { defineConfig, devices } from '@playwright/test';

// Storefront end-to-end tests: the real buyer site, API, worker and database, with Stripe in test
// mode (README.md). Started by scripts/e2e/start-stack.sh, so no webServer here.
//
// One worker: the tests share one database and the Market's per-address limits, and every buyer
// signs in from the same address. No retries: a flaky test is fixed at its cause (CI rules).
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.e2e.ts',
  outputDir: '../../../.local/e2e/results',
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  // Stripe's frames load from js.stripe.com and the API reads every payment back from Stripe.
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI
    ? [['list'], ['html', { outputFolder: '../../../.local/e2e/report', open: 'never' }]]
    : 'list',
  use: {
    baseURL: process.env.STOREFRONT_URL ?? 'http://storefront.localhost:3003',
    // The Market's locale: the Payment Element then asks no postcode for an Australian card.
    locale: 'en-AU',
    timezoneId: 'Australia/Brisbane',
    screenshot: 'only-on-failure',
    trace: 'off',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
