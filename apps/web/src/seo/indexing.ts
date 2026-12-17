import 'server-only';
import { SAMPLE_DATA } from '../storefront/source.ts';
import { storefrontApiConfig } from '../storefront/config.ts';
import { loadSiteSeo, readSiteSeoWith, type SiteSeo } from './seo-settings.ts';

/**
 * Whether search engines may index the buyer site (SEO settings, phase 3). All three must hold:
 *   1. the env ceiling `STOREFRONT_INDEXING=on` (unset or any other value keeps them out: an
 *      operator can close the index without a release, and a stack that is not production never
 *      opens it);
 *   2. the storefront no longer runs on sample data;
 *   3. the Market's panel switch (`GET storefront/seo`, `indexing`) is `on`.
 * Read at request time, never at build. A failed settings read keeps the last good answer for a
 * while and then answers off (`seo-settings.ts`).
 */
export const STOREFRONT_INDEXING_ENV = 'STOREFRONT_INDEXING';

/** The response header that keeps every page and file out of the index while indexing is off. */
export const NOINDEX_HEADER = { name: 'X-Robots-Tag', value: 'noindex, nofollow' } as const;

type Env = Readonly<Record<string, string | undefined>>;

/** Conditions 1 and 2: whether the panel switch may open the index at all. */
export function indexingAllowed(
  env: Env = process.env,
  sampleData: boolean = SAMPLE_DATA,
): boolean {
  return env[STOREFRONT_INDEXING_ENV] === 'on' && !sampleData;
}

/** The three-condition rule for settings already read. */
export function indexingOnFor(
  site: Pick<SiteSeo, 'indexing'>,
  env: Env = process.env,
  sampleData: boolean = SAMPLE_DATA,
): boolean {
  return indexingAllowed(env, sampleData) && site.indexing;
}

/**
 * The rule for the current request (pages, robots, sitemap). The settings are read only when the
 * env and the data allow indexing, so a closed stack costs no API read.
 */
export async function indexingOn(): Promise<boolean> {
  if (!indexingAllowed()) return false;
  return indexingOnFor(await loadSiteSeo());
}

interface Incoming {
  get(name: string): string | null;
}

/** The rule for a request the proxy holds (its headers in hand). */
export async function indexingOnWith(incoming: Incoming): Promise<boolean> {
  if (!indexingAllowed()) return false;
  return indexingOnFor(await readSiteSeoWith(storefrontApiConfig(), incoming));
}
