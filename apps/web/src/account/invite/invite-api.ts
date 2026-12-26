'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  amountOf,
  FRIEND_CODE_SHAPE,
  friendOfferOf,
  minOrderOf,
  rewardOf,
  wholeOf,
  type FriendOffer,
  type InviteReward,
} from '../../invite/friend-offer.ts';
import { useStore } from '../../shell/store-context.tsx';
import type { Money } from '../../storefront/types.ts';
import { call, isRecord, type ApiResult } from '../customer-api.ts';

// Invite friends (marketing plan PR 3.4) through the same-origin relay. The API takes the buyer from
// the session cookie; it names no friend and never says why a reward waits.

/** The buyer's own code, what it gives and how their invites stand. */
export interface MyInvites {
  /** Null until the buyer has an order of their own: only then may they invite. */
  readonly code: string | null;
  /** What the buyer gets for each friend. */
  readonly mine: InviteReward;
  /** What the friend gets, and the order it takes. */
  readonly friend: FriendOffer;
  /** Friends who joined and whose reward is still to come. */
  readonly waiting: number;
  readonly rewarded: number;
  /** The friends one buyer is rewarded for at most. */
  readonly maxRewarded: number;
  readonly earned: Money;
  readonly earnedPoints: number;
}

const count = (value: unknown): number | undefined =>
  Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : undefined;

/**
 * `GET promotions/referral/me`: null for a program in test mode, which gives nothing yet and is not
 * offered; undefined when a part cannot be read.
 */
export function myInvitesOf(json: Record<string, unknown>): MyInvites | null | undefined {
  if (json.testMode !== false) return json.testMode === true ? null : undefined;
  const { code, currency } = json;
  const mine = rewardOf(json.referrerRewardMinor, json.referrer, currency, json.pointsName);
  const friend = friendOfferOf(json);
  const waiting = count(json.pending);
  const rewarded = count(json.qualified);
  const maxRewarded = wholeOf(json.maxRewarded);
  const earned = amountOf(json.earnedMinor, currency);
  // Absent from an API that is one release older: none.
  const earnedPoints = count(json.earnedPoints ?? 0);
  if (
    (code !== null && (typeof code !== 'string' || !FRIEND_CODE_SHAPE.test(code))) ||
    mine === undefined ||
    friend === undefined ||
    waiting === undefined ||
    rewarded === undefined ||
    maxRewarded === undefined ||
    earned === undefined ||
    earnedPoints === undefined
  ) {
    return undefined;
  }
  return { code, mine, friend, waiting, rewarded, maxRewarded, earned, earnedPoints };
}

/** The invite the buyer came by. */
export interface ReceivedInvite {
  /** `waiting` and `ended` say nothing of the reason, and neither does the page. */
  readonly state: 'waiting' | 'rewarded' | 'ended';
  readonly reward: InviteReward;
  readonly minOrder: Money | null;
  /** The instant by which the order must be delivered; null when there is no order left to place. */
  readonly expiresAt: string | null;
}
export interface Received {
  /** The buyer may still use a friend's code; using it has the last word. */
  readonly canJoin: boolean;
  readonly invite: ReceivedInvite | null;
}

/** `GET promotions/referral/invite`. */
export function receivedOf(json: Record<string, unknown>): Received | undefined {
  const { canJoin, invite } = json;
  if (typeof canJoin !== 'boolean') return undefined;
  if (invite === null) return { canJoin, invite: null };
  if (!isRecord(invite)) return undefined;
  const { state, expiresAt, currency } = invite;
  const reward = rewardOf(invite.refereeRewardMinor, invite.referee, currency, invite.pointsName);
  const minOrder = minOrderOf(invite.minFirstOrderMinor, currency);
  if (state !== 'waiting' && state !== 'rewarded' && state !== 'ended') return undefined;
  if (
    expiresAt !== null &&
    (typeof expiresAt !== 'string' || Number.isNaN(Date.parse(expiresAt)))
  ) {
    return undefined;
  }
  return reward === undefined || minOrder === undefined
    ? undefined
    : { canJoin, invite: { state, reward, minOrder, expiresAt } };
}

export const readReceived = (): Promise<ApiResult<Received>> =>
  call('GET', 'promotions/referral/invite', undefined, receivedOf);

/** The API's own "no program": promotions are off, or nothing is offered now. */
const isOff = (code: string): boolean =>
  code === 'promotions.disabled' || code === 'promotions.not-found';

/** What became of a friend's code. */
export type JoinAnswer =
  | 'joined'
  /** This account cannot use it. The API gives no reason, and neither does the page. */
  | 'not-eligible'
  /** No such code, or no program now. */
  | 'not-found'
  | 'throttled'
  | 'signed-out'
  | 'failed';

/**
 * `POST promotions/referral/apply`. The API refuses a buyer who joined already, also when the answer
 * to their first try was lost on the way: so a refusal looks for an invite before it is told.
 */
export async function joinByFriend(code: string): Promise<JoinAnswer> {
  const result = await call('POST', 'promotions/referral/apply', { code }, (json) =>
    json.status === 'PENDING' ? true : undefined,
  );
  if (result.kind === 'ok') return 'joined';
  if (result.kind === 'signed-out' || result.kind === 'throttled') return result.kind;
  if (result.kind === 'invalid' && result.code === 'promotions.referral-not-eligible') {
    const own = await readReceived();
    // Not known: the buyer tries again rather than lose an invite they may have used.
    if (own.kind !== 'ok') return own.kind === 'signed-out' ? 'signed-out' : 'failed';
    return own.value.invite === null ? 'not-eligible' : 'joined';
  }
  return result.kind === 'invalid' && (result.code === 'validation.failed' || isOff(result.code))
    ? 'not-found'
    : 'failed';
}

export type ReadState<T> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ok'; readonly value: T }
  /** Nothing to show: no program for this buyer, signed out, or the sample store. */
  | { readonly kind: 'off' }
  | { readonly kind: 'failed' };

/** A read of the signed-in buyer, made each time a page opens; `reload` keeps a good answer. */
function useRead<T>(read: () => Promise<ReadState<T>>) {
  const { live, customer } = useStore();
  const signedIn = live && customer !== null;
  const [state, setState] = useState<ReadState<T>>({ kind: signedIn ? 'loading' : 'off' });
  const reload = useCallback(async () => {
    const next = await read();
    setState((before) => (next.kind === 'failed' && before.kind === 'ok' ? before : next));
  }, [read]);
  useEffect(() => {
    setState({ kind: signedIn ? 'loading' : 'off' });
    if (signedIn) void reload();
  }, [signedIn, reload]);
  return { state, reload };
}

const notRead = (result: Exclude<ApiResult<unknown>, { kind: 'ok' }>): ReadState<never> => ({
  kind:
    result.kind === 'signed-out' || (result.kind === 'invalid' && isOff(result.code))
      ? 'off'
      : 'failed',
});

async function readMine(): Promise<ReadState<MyInvites>> {
  // The reader cannot say "test mode" and "unreadable" with one undefined, so it wraps the answer.
  const result = await call('GET', 'promotions/referral/me', undefined, (json) => {
    const mine = myInvitesOf(json);
    return mine === undefined ? undefined : { mine };
  });
  if (result.kind === 'ok') {
    const { mine } = result.value;
    return mine === null ? { kind: 'off' } : { kind: 'ok', value: mine };
  }
  return notRead(result);
}

async function readInvite(): Promise<ReadState<Received>> {
  const result = await readReceived();
  return result.kind === 'ok' ? { kind: 'ok', value: result.value } : notRead(result);
}

export const useMyInvites = () => useRead(readMine);
export const useReceived = () => useRead(readInvite);
