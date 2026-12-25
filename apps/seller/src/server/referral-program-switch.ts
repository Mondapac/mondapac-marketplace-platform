import 'server-only';
import { headers } from 'next/headers';
import { REFERRAL_PROGRAM_PATH, SELLER_REFERRAL_PERMISSION } from '../referrals/types.ts';
import { panelHostFor } from './bff.ts';
import { panelConfig } from './config.ts';
import { serverGet } from './server-fetch.ts';
import type { SellerSession } from './session.ts';

/** How long one store's answer is kept: a program opened or closed shows within this time. */
export const PROGRAM_TTL_MS = 60_000;
/** A slow read must not hold every page: after this long the page stays hidden. */
const READ_TIMEOUT_MS = 1_500;
/** After a read that failed the page stays hidden this long, so an outage does not slow every page. */
export const PROGRAM_RETRY_MS = 5_000;
/** The answers kept at once; full, the oldest goes. */
export const PROGRAM_KEPT_MAX = 1_000;

const kept = new Map<string, { readonly shown: boolean; readonly until: number }>();

/**
 * While there is nothing to see in Refer a seller (the Market's switch is off, or the program takes
 * no new shops and this store is in none) the session loses its key, so the menu, search and the
 * page agree. The API goes on judging every call itself. A read that fails hides it too, for a few
 * seconds.
 */
export async function withReferralProgram(session: SellerSession): Promise<SellerSession> {
  if (!session.permissionKeys.includes(SELLER_REFERRAL_PERMISSION)) return session;
  if (session.sellerAccessState === 'approved' && (await shownTo(session.sellerId))) return session;
  return {
    ...session,
    permissionKeys: session.permissionKeys.filter((key) => key !== SELLER_REFERRAL_PERMISSION),
  };
}

async function shownTo(sellerId: string): Promise<boolean> {
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId;
  if (marketId === undefined) return false;
  const key = `${marketId}/${sellerId}`;
  const last = kept.get(key);
  if (last !== undefined && last.until > Date.now()) return last.shown;
  const read = await serverGet<{ shown?: unknown }>(REFERRAL_PROGRAM_PATH, {
    timeoutMs: READ_TIMEOUT_MS,
  });
  const answered = read.kind === 'ok' && typeof read.body?.shown === 'boolean';
  const shown = answered && read.body.shown === true;
  kept.delete(key);
  const oldest = kept.size >= PROGRAM_KEPT_MAX ? kept.keys().next().value : undefined;
  if (oldest !== undefined) kept.delete(oldest);
  kept.set(key, {
    shown,
    until: Date.now() + (answered ? PROGRAM_TTL_MS : PROGRAM_RETRY_MS),
  });
  return shown;
}

/** For tests: every spec starts without an answer. */
export const forgetReferralProgram = (): void => kept.clear();
