import { expect, test, type BrowserContext } from '@playwright/test';
import { admin, adminCode, newBuyer, type ApiSession } from './support/backend.mjs';
import { openChecked, signedInAdmin } from './support/admin.ts';
import { logIn } from './support/storefront.ts';

// The full publish gate of a buyer language (language module build phase 10), end to end on the
// real stack: a Draft language's page lists the six checks with Publish off; the server refuses a
// publish it does not allow, after the two-step code and without changing the language; the Turn
// off impact is a count; a buyer whose Market publishes only English sees no Language card and no
// notice. Only Seller terms is published here (the sample of the sellers pack) and no lawyer signed,
// so no language can pass the gate: the publish, turn-off and one-time-notice path of a Published
// language is covered by unit tests until the legal pages are written (design D4,
// FE-20261206-language-publish-e2e).

// Not a starting language (config/language-seed/AU.json): the worker adds and publishes those by itself.
const LANGUAGE = 'de';
const PATH = `/languages/admin/languages/${LANGUAGE}`;

interface MarketLanguageRow {
  readonly code: string;
  readonly version: number;
  readonly state: string;
}

let panel: BrowserContext;
test.beforeAll(async ({ browser }) => {
  panel = await signedInAdmin(browser);
});
test.afterAll(async () => {
  await panel?.close();
});

/** The Market's row of the language, or undefined when it is not added. */
async function rowOf(api: ApiSession): Promise<MarketLanguageRow | undefined> {
  const list = (await api.ok('GET', '/languages/admin/languages')) as {
    languages: MarketLanguageRow[];
  };
  return list.languages.find((row) => row.code === LANGUAGE);
}

test('a Draft language lists its publish checks, and the server refuses to publish it', async () => {
  const api = await admin();
  // A Draft from an earlier run is reused; one that was ever published would not be removable.
  if ((await rowOf(api)) === undefined) {
    const added = await api.request('POST', '/languages/admin/languages', { language: LANGUAGE });
    expect(added.status).toBeLessThan(300);
  }
  try {
    await checkDraft(api);
  } finally {
    // Leave the Market as it was, also when a check above failed: the never-published Draft goes.
    const row = await rowOf(api);
    if (row?.state === 'draft') {
      await api.request('POST', `${PATH}/remove`, { expectedVersion: row.version });
    }
  }
  expect(await rowOf(api)).toBeUndefined();
});

async function checkDraft(api: ApiSession) {
  const before = await rowOf(api);
  expect(before?.state).toBe('draft');

  const { page, problems } = await openChecked(panel, `/settings/languages/${LANGUAGE}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('German');
  await expect(page.getByText('Legal pages, in English only: lawyer sign-off')).toBeVisible();
  await expect(page.getByText('No English yet')).toHaveCount(3);
  await expect(page.getByText('Not signed', { exact: true })).toHaveCount(1);
  await expect(page.getByText(/checks? left\./)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  expect(problems).toEqual([]);
  await page.close();

  const gate = (await api.ok('GET', `${PATH}/gate`)) as {
    ready: boolean;
    legalPages: { page: string; status: string }[];
  };
  expect(gate.ready).toBe(false);
  expect(gate.legalPages.map((entry) => `${entry.page}: ${entry.status}`)).toEqual([
    'terms: english-missing',
    'privacy: english-missing',
    'cookies: english-missing',
    'seller-terms: not-signed',
  ]);
  const impact = (await api.ok('GET', `${PATH}/turn-off-impact`)) as { buyers: number | null };
  expect(typeof impact.buyers).toBe('number');
  expect(impact.buyers).toBeGreaterThanOrEqual(0);

  // A direct call: the two-step code first, then the gate asked again on the server.
  const first = await api.request('POST', `${PATH}/publish`, { expectedVersion: before!.version });
  expect(first.status).toBe(403);
  const asked = first.body as { code: string; details?: { actionKey?: string } };
  expect(asked.code).toBe('second-factor.required');
  const verified = await api.request('POST', '/identity/admin/step-up/verify', {
    actionKey: asked.details?.actionKey,
    code: await adminCode(),
  });
  expect(verified.status).toBeLessThan(300);
  const refused = await api.request('POST', `${PATH}/publish`, {
    expectedVersion: before!.version,
  });
  expect(refused.status).toBe(409);
  expect((refused.body as { code: string }).code).toBe('languages.gate-not-ready');
  expect((await rowOf(api))?.state).toBe('draft');
}

test('a buyer of an English-only Market sees no Language card and no notice', async ({ page }) => {
  const buyer = await newBuyer('language');
  await logIn(page, buyer);
  await page.goto('/account/settings');
  await expect(page.getByLabel('Full name')).toBeVisible();
  // Exact: the side rail's heading is the buyer's name, which holds the tag ("e2e-language-…").
  await expect(page.getByRole('heading', { name: 'Language', exact: true })).toHaveCount(0);
  await expect(page.getByText(/no longer available/)).toHaveCount(0);
});
