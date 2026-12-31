import 'server-only';
import { headers } from 'next/headers';
import {
  STORE_HOURS_MANAGE_PERMISSION,
  STORE_HOURS_PATH,
  STORE_HOURS_VIEW_PERMISSION,
  storeHoursOf,
} from '../store-hours/types.ts';
import { STORE_STATUS_PATH } from '../store-hours/closing/types.ts';
import { storeStatusNowOf } from '../store-status/types.ts';
import { panelHostFor } from './bff.ts';
import { panelConfig } from './config.ts';
import { serverGet } from './server-fetch.ts';
import type { SellerSession } from './session.ts';

/** How long one Market's answer is kept: a switch turned on or off shows within this time. */
export const SWITCH_TTL_MS = 60_000;
/** A slow read must not hold every page: after this long store hours stay hidden. */
const READ_TIMEOUT_MS = 1_500;

const kept = new Map<string, { readonly enabled: boolean; readonly until: number }>();

const KEYS: readonly string[] = [STORE_HOURS_VIEW_PERMISSION, STORE_HOURS_MANAGE_PERMISSION];

/**
 * While the Market's store hours are switched off (ADR-0064 decision 10, R18) nothing of them shows:
 * the session loses both keys, so the menu, the Settings hub, search and the page agree. The API goes
 * on judging every call itself. A read that fails hides them too, and is not kept. A waiting seller
 * keeps them: it has no menu or hub to show them in, and its page asks the API (ADR-0071 decision 2).
 */
export async function withStoreHoursSwitch(session: SellerSession): Promise<SellerSession> {
  if (!KEYS.some((key) => session.permissionKeys.includes(key))) return session;
  if (session.sellerAccessState === 'pending') return session;
  const shown =
    session.sellerAccessState === 'approved' &&
    session.permissionKeys.includes(STORE_HOURS_VIEW_PERMISSION) &&
    // In a support visit (SEL-08) the status tells it: a read of the hours is a page the admin opened.
    (await (session.actingAs == null
      ? switchedOn(STORE_HOURS_PATH, storeHoursOf)
      : storeStatusShown(session)));
  if (shown) return session;
  return {
    ...session,
    permissionKeys: session.permissionKeys.filter((key) => !KEYS.includes(key)),
  };
}

/**
 * Whether the store status shows (seller panel upgrade PR 1.5): to every member of an approved store
 * while the same switch is on. Read from the status itself, which needs no key.
 */
export const storeStatusShown = async (session: SellerSession): Promise<boolean> =>
  session.sellerAccessState === 'approved' &&
  (await switchedOn(
    STORE_STATUS_PATH,
    storeStatusNowOf,
    session.actingAs == null ? {} : { 'x-background-poll': '1' },
  ));

async function switchedOn(
  path: string,
  viewOf: (body: unknown) => { readonly enabled: boolean } | null,
  own: Readonly<Record<string, string>> = {},
): Promise<boolean> {
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId;
  if (marketId === undefined) return false;
  const last = kept.get(marketId);
  if (last !== undefined && last.until > Date.now()) return last.enabled;
  const read = await serverGet<unknown>(path, { timeoutMs: READ_TIMEOUT_MS, headers: own });
  const view = read.kind === 'ok' ? viewOf(read.body) : null;
  if (view === null) return false;
  kept.set(marketId, { enabled: view.enabled, until: Date.now() + SWITCH_TTL_MS });
  return view.enabled;
}

/** For tests: every spec starts without an answer. */
export const forgetStoreHoursSwitch = (): void => kept.clear();
