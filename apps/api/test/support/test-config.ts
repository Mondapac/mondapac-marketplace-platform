import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseMarketId, type MarketId } from '@mondapac/shared-kernel';
import { loadAppConfig, type AppConfig } from '../../src/platform/config/app-config';

const REPO_ROOT = path.resolve(__dirname, '../../../..');

/** The real Market configuration plus the synthetic second market used by tests. */
export const TEST_MARKET_CONFIG_DIRS = [
  path.join(REPO_ROOT, 'config/markets'),
  path.join(REPO_ROOT, 'test/fixtures/markets'),
] as const;

/** The real ServiceArea configuration plus the synthetic market's areas. */
export const TEST_SERVICE_AREA_CONFIG_DIRS = [
  path.join(REPO_ROOT, 'config/service-areas'),
  path.join(REPO_ROOT, 'test/fixtures/service-areas'),
] as const;

/** The real area outlines plus the synthetic market's (ZZ). */
export const TEST_SERVICE_AREA_BOUNDARY_DIRS = [
  path.join(REPO_ROOT, 'config/service-area-boundaries'),
  path.join(REPO_ROOT, 'test/fixtures/service-area-boundaries'),
] as const;

/** The real bundled postal-area files plus the synthetic market's (ZZ). */
export const TEST_POSTAL_AREA_DIRS = [
  path.join(REPO_ROOT, 'config/postal-areas'),
  path.join(REPO_ROOT, 'test/fixtures/postal-areas'),
] as const;

/** The real light map files plus the synthetic market's (ZZ). */
export const TEST_MARKET_MAP_DIRS = [
  path.join(REPO_ROOT, 'config/market-map'),
  path.join(REPO_ROOT, 'test/fixtures/market-map'),
] as const;

/** The real translation catalogues plus the synthetic market's locale (ZZ: ja). */
export const TEST_LOCALE_CONFIG_DIRS = [
  path.join(REPO_ROOT, 'config/locales'),
  path.join(REPO_ROOT, 'test/fixtures/locales'),
] as const;

interface RawMarketFile {
  allowedOrigins: Record<'admin' | 'seller' | 'customer' | 'agent', string[]>;
  identity: {
    sellerSignUp?: { open: boolean };
    links: { targets: Partial<Record<'admin' | 'seller' | 'agent', Record<string, string>>> };
  };
}

function readMarketFiles(): Map<string, RawMarketFile> {
  const files = new Map<string, RawMarketFile>();
  for (const directory of TEST_MARKET_CONFIG_DIRS) {
    for (const name of readdirSync(directory).filter((file) => file.endsWith('.json'))) {
      files.set(
        path.basename(name, '.json'),
        JSON.parse(readFileSync(path.join(directory, name), 'utf8')) as RawMarketFile,
      );
    }
  }
  return files;
}

/** The origin of a panel population's link pages in a Market's checked-in configuration. */
function panelOriginOf(file: RawMarketFile, population: 'admin' | 'seller' | 'agent'): string {
  const pages = Object.values(file.identity.links.targets[population] ?? {});
  const origins = new Set(pages.map((page) => new URL(page).origin));
  if (origins.size !== 1) {
    throw new Error(`expected one ${population} panel origin, found ${origins.size}`);
  }
  return [...origins][0]!;
}

let panelDirs: readonly string[] | undefined;

/**
 * Test-only Market configuration for HTTP tests of admin, seller and agent routes (identity design
 * 6.4, Ali's ruling of 2026-10-08; ADR-0045 decision 7). Admin, seller and agent routes refuse every unsafe request whose
 * `Origin` is not on the population's list, and AU's lists stay empty until D2, so the real AU
 * file refuses them all (tested against the checked-in files in
 * `src/platform/call-context/call-context.spec.ts`, "is refused with the checked-in
 * configuration while its list is empty", and `test/route-population.e2e.spec.ts`, "applies
 * the checked-in list"). Here an empty admin, seller or agent list is filled with the origin of that
 * population's own link pages, the value D2 is expected to configure; every other value is the
 * checked-in one, and a list that is already set (ZZ) is kept. Seller sign-up is opened too: AU's
 * checked-in switch is closed, and these tests create sellers through it. Written once per test process to
 * a temporary folder. Tests only: no path under `src/` may import it (Ali, PR #179).
 */
export function panelOriginMarketConfigDirs(): readonly string[] {
  if (panelDirs !== undefined) return panelDirs;
  const directory = mkdtempSync(path.join(tmpdir(), 'markets-panel-'));
  for (const [code, file] of readMarketFiles()) {
    for (const population of ['admin', 'seller', 'agent'] as const) {
      if (file.allowedOrigins[population].length === 0) {
        file.allowedOrigins[population] = [panelOriginOf(file, population)];
      }
    }
    file.identity.sellerSignUp = { open: true };
    writeFileSync(path.join(directory, `${code}.json`), JSON.stringify(file));
  }
  panelDirs = Object.freeze([directory]);
  return panelDirs;
}

/**
 * The origin headers a panel's BFF sends with an unsafe request (ADR-0034 decision 3): `Origin`
 * equal to the panel's origin in the Market (the origin of its link pages) and
 * `Sec-Fetch-Site: same-origin`.
 */
export function panelHeaders(
  code: string,
  population: 'admin' | 'seller' | 'agent',
): { readonly origin: string; readonly 'sec-fetch-site': 'same-origin' } {
  const file = readMarketFiles().get(code);
  if (file === undefined) throw new Error(`panelHeaders: no Market file for ${code}`);
  return { origin: panelOriginOf(file, population), 'sec-fetch-site': 'same-origin' };
}

/** Both market fixtures (ADR-0003 decision 9): the launch market and a synthetic one. */
export const TEST_MARKETS = ['AU', 'ZZ'] as const;

/** A Market code parsed with the kernel's rule; a malformed code is a mistake in the test. */
export function testMarketId(code: string): MarketId {
  const parsed = parseMarketId(code);
  if (!parsed.ok) throw new Error(`testMarketId: malformed market code "${code}"`);
  return parsed.value;
}

/** {@link TEST_MARKETS} as parsed Market ids. */
export const TEST_MARKET_IDS: readonly MarketId[] = TEST_MARKETS.map(testMarketId);

/** A fixed public pepper for the keyed hash of single-use codes: tests need no real secret. */
export const TEST_CODE_PEPPER = 'test-only-promotions-code-pepper-0123456789';

/** A fixed public key of the agents key ring (join codes): tests need no real secret. */
export const TEST_AGENTS_HMAC_KEY = 'test-only-agents-hmac-key-0123456789abcdef';

/**
 * Application config for tests: both markets hosted, the `api` role, logging quiet unless
 * overridden (`testAppConfig({ APP_ROLE: 'worker' })` for the worker role).
 */
export function testAppConfig(overrides: Record<string, string> = {}): AppConfig {
  return {
    ...loadAppConfig({
      NODE_ENV: 'test',
      APP_ROLE: 'api',
      HOSTED_MARKETS: TEST_MARKETS.join(','),
      PROMOTIONS_CODE_PEPPER: TEST_CODE_PEPPER,
      AGENTS_HMAC_KEY_K1: TEST_AGENTS_HMAC_KEY,
      // Never connected to unless a suite overrides it with a real database.
      DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused',
      ...overrides,
    }),
    marketConfigDirs: TEST_MARKET_CONFIG_DIRS,
    serviceAreaConfigDirs: TEST_SERVICE_AREA_CONFIG_DIRS,
    serviceAreaBoundaryDirs: TEST_SERVICE_AREA_BOUNDARY_DIRS,
    postalAreaDirs: TEST_POSTAL_AREA_DIRS,
    marketMapDirs: TEST_MARKET_MAP_DIRS,
    localeConfigDirs: TEST_LOCALE_CONFIG_DIRS,
  };
}
