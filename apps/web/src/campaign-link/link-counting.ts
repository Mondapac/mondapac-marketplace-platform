import 'server-only';
import { apiGet } from '../storefront/api.ts';
import type { KeepRule } from '../storefront/page-read-cache.ts';

const keep: KeepRule = (answer) => answer.kind === 'ok';

/**
 * Whether the Market counts the sales of campaign links, so the cookie bar asks about it. Read for
 * every page, so it is shared for a few seconds; a failure or the sample data is "no": nothing is
 * asked and nothing is remembered.
 */
export async function loadLinkCounting(): Promise<boolean> {
  const read = await apiGet<{ readonly counting?: unknown } | null>(
    'marketing/campaign-links/counting',
    { share: keep },
  );
  return read.kind === 'ok' && read.body?.counting === true;
}
