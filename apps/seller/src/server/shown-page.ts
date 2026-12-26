import 'server-only';
import { headers } from 'next/headers';
import { panelHostFor } from './bff.ts';
import { panelConfig } from './config.ts';
import { serverGet } from './server-fetch.ts';
import type { SellerSession } from './session.ts';

/** How long one store's answer is kept: a page opened or closed shows within this time. */
export const SHOWN_TTL_MS = 60_000;
/** A slow read must not hold every page: after this long the page stays hidden. */
const READ_TIMEOUT_MS = 1_500;
/** After a read that failed the page stays hidden this long, so an outage does not slow every page. */
export const SHOWN_RETRY_MS = 5_000;
/** The answers kept at once; full, the oldest goes. */
export const SHOWN_KEPT_MAX = 1_000;

/**
 * A page of the menu that is there only while the store has something to see on it: otherwise the
 * session loses the page's key, so the menu, search and the page agree. The API goes on judging every
 * call itself. A read that fails hides the page too, for a few seconds.
 */
export function shownPage(options: {
  readonly permission: string;
  readonly path: string;
  /** Whether the answer shows the page; undefined when it cannot be read. */
  readonly shown: (body: unknown) => boolean | undefined;
}) {
  const kept = new Map<string, { readonly shown: boolean; readonly until: number }>();

  async function shownTo(sellerId: string): Promise<boolean> {
    const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId;
    if (marketId === undefined) return false;
    const key = `${marketId}/${sellerId}`;
    const last = kept.get(key);
    if (last !== undefined && last.until > Date.now()) return last.shown;
    const read = await serverGet<unknown>(options.path, { timeoutMs: READ_TIMEOUT_MS });
    const answer = read.kind === 'ok' ? options.shown(read.body) : undefined;
    const shown = answer === true;
    kept.delete(key);
    const oldest = kept.size >= SHOWN_KEPT_MAX ? kept.keys().next().value : undefined;
    if (oldest !== undefined) kept.delete(oldest);
    kept.set(key, {
      shown,
      until: Date.now() + (answer === undefined ? SHOWN_RETRY_MS : SHOWN_TTL_MS),
    });
    return shown;
  }

  return {
    inSession: async (session: SellerSession): Promise<SellerSession> => {
      if (!session.permissionKeys.includes(options.permission)) return session;
      if (session.sellerAccessState === 'approved' && (await shownTo(session.sellerId))) {
        return session;
      }
      return {
        ...session,
        permissionKeys: session.permissionKeys.filter((key) => key !== options.permission),
      };
    },
    /** For tests: every spec starts without an answer. */
    forget: (): void => kept.clear(),
  };
}
