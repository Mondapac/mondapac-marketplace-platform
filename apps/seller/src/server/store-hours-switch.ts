import 'server-only';
import { headers } from 'next/headers';
import {
  STORE_HOURS_MANAGE_PERMISSION,
  STORE_HOURS_PATH,
  STORE_HOURS_VIEW_PERMISSION,
  storeHoursOf,
} from '../store-hours/types.ts';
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
 * on judging every call itself. A read that fails hides them too, and is not kept.
 */
export async function withStoreHoursSwitch(session: SellerSession): Promise<SellerSession> {
  if (!KEYS.some((key) => session.permissionKeys.includes(key))) return session;
  const shown =
    session.sellerAccessState === 'approved' &&
    session.permissionKeys.includes(STORE_HOURS_VIEW_PERMISSION) &&
    (await switchedOn());
  if (shown) return session;
  return {
    ...session,
    permissionKeys: session.permissionKeys.filter((key) => !KEYS.includes(key)),
  };
}

async function switchedOn(): Promise<boolean> {
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId;
  if (marketId === undefined) return false;
  const last = kept.get(marketId);
  if (last !== undefined && last.until > Date.now()) return last.enabled;
  const read = await serverGet<unknown>(STORE_HOURS_PATH, { timeoutMs: READ_TIMEOUT_MS });
  const view = read.kind === 'ok' ? storeHoursOf(read.body) : null;
  if (view === null) return false;
  kept.set(marketId, { enabled: view.enabled, until: Date.now() + SWITCH_TTL_MS });
  return view.enabled;
}

/** For tests: every spec starts without an answer. */
export const forgetStoreHoursSwitch = (): void => kept.clear();
