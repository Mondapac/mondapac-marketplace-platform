import { err, ok, type Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { statusOf, type AccountSnapshot } from '../domain/connected-account';
import {
  coolingOffAfter,
  isCoolingOff,
  isExternalAccountEvent,
  kindOf,
  laterOf,
  startsCoolingOff,
  type ChangeKind,
} from '../domain/payout-change';
import { decideHmac, type HmacDecision } from './external-account-check';
import type { PaymentsDependencies } from './payments-dependencies';
import type { ConnectedAccountRecord } from './ports/connected-account-store';
import { announceChange } from './payout-change-news';
import { alertHmacKeyMissing } from './transfer-alerts';

/** Why the account was read: a Connect event, or an admin's "Check now" (no event at all). */
export type AccountReadSource =
  | { readonly kind: 'webhook'; readonly eventId: string; readonly type: string }
  | { readonly kind: 'live-check' };

export interface StoredRead {
  /** False when a later read was stored already and this one, of a live check, left no trace. */
  readonly stored: boolean;
  /** False when the key of the bank account's hash is missing: a changed bank cannot be seen. */
  readonly bankCompared: boolean;
}

/**
 * Stores what one read of a connected account showed, in the caller's open unit: the state, the
 * hash of the default external account, a detected bank change with its waiting period and pause,
 * Stripe's closing of the account, and a pause Stripe does not show. The one way a read is stored, whoever asked for it. `conflict`:
 * another change got in first; the caller rolls the unit back and starts again.
 */
export async function storeAccountRead(
  deps: PaymentsDependencies,
  context: CallContext,
  row: ConnectedAccountRecord,
  snapshot: AccountSnapshot,
  readAt: Temporal.Instant,
  source: AccountReadSource,
): Promise<Result<StoredRead, { readonly code: 'conflict' }>> {
  const { market } = context;
  const { sellerId } = row;
  const status = statusOf(snapshot, row.status);
  const applied = await deps.accounts.applyRead(market, sellerId, snapshot, status, readAt);
  // A live check that a newer read overtook decides nothing: its bank account may be the old one.
  // An event still goes on: it reports a change, which is recorded once by its own id.
  if (!applied && source.kind === 'live-check') return ok({ stored: false, bankCompared: true });
  let pausedUntil = row.payoutsPausedUntil;
  // The default external account's keyed hash (package 6c): first stamped, re-stamped under a
  // newer key, or found different, which is a changed bank account whatever read found it.
  const decision = decideHmac(
    deps.keyring,
    row.externalAccountHmac,
    snapshot.defaultExternalAccountId,
  );
  const nextHmac =
    decision.kind === 'stamp' || decision.kind === 'restamp' || decision.kind === 'changed'
      ? decision.next
      : undefined;
  if (
    decision.kind === 'key-missing' &&
    (row.externalAccountHmac !== null || row.firstBankPending)
  ) {
    await alertHmacKeyMissing(deps, context, sellerId);
  }
  /** Records one change with its cooling-off and pause (and the new hash) in this unit. */
  const record = async (kind: ChangeKind): Promise<'recorded' | 'duplicate' | 'conflict'> => {
    const until = coolingOffAfter(
      kind,
      readAt,
      deps.policy.bankChangeCoolingOffHours(market),
      row.coolingOffUntil,
    );
    const changeId = deps.ids.next<'PayoutChange'>();
    const change = {
      id: changeId,
      kind,
      detectedAt: readAt,
      coolingOffUntil: startsCoolingOff(kind) ? until : null,
      sourceEventId: source.kind === 'webhook' ? source.eventId : null,
      detectedBy: source.kind,
      ...(nextHmac === undefined ? {} : { externalAccountHmac: nextHmac }),
    };
    const recorded = await deps.accounts.recordChange(
      market,
      sellerId,
      change,
      row.lastChangeId,
      until,
      readAt,
    );
    if (recorded === 'recorded') {
      pausedUntil = laterOf(row.payoutsPausedUntil, until);
      await announceChange(deps, context, sellerId, change);
    }
    return recorded;
  };
  /**
   * The first bank account of an account that replaced a closed one is a change, never an onboarding.
   * Only with its hash: until this very bank account is on record nothing is paid out, so the next one
   * can never pass for it.
   */
  const firstBank = row.firstBankPending && nextHmac !== undefined;
  let hmacWritten = false;
  if (applied && status === 'rejected' && row.status !== 'rejected') {
    // Stripe closed the account: the one change of this read, whatever event brought it.
    if ((await record('closed')) === 'conflict') return err({ code: 'conflict' });
    hmacWritten = true;
  } else if (firstBank) {
    if ((await record('replaced')) === 'conflict') return err({ code: 'conflict' });
    hmacWritten = true;
  } else if (
    source.kind === 'webhook' &&
    isExternalAccountEvent(source.type) &&
    !(await isRecordedReplacement(deps, context, row, snapshot, source.type, decision))
  ) {
    const kind = kindOf(source.type, {
      hasEarlierChange: row.lastChangeId !== null,
      neverEnabled:
        (row.status === 'not-started' || row.status === 'pending') && !row.payoutsEnabled,
      externalAccountCount: snapshot.externalAccountCount,
    });
    // A different account than the one on record is never the onboarding.
    const recorded = await record(
      decision.kind === 'changed' && kind === 'initial' ? 'updated' : kind,
    );
    // Another change got in first: nothing is kept, the event is read and applied again.
    if (recorded === 'conflict') return err({ code: 'conflict' });
    hmacWritten = recorded === 'recorded';
  }
  if (!hmacWritten && nextHmac !== undefined) {
    if (decision.kind === 'changed') {
      // A bank account that differs from the one on record, found by a read that no
      // external-account event reported: the same change, waiting period and pause.
      if ((await record('updated')) === 'conflict') return err({ code: 'conflict' });
    } else if (
      (await deps.accounts.stampExternalAccountHmac(
        market,
        sellerId,
        row.externalAccountHmac,
        nextHmac,
        readAt,
      )) !== 'stamped'
    ) {
      return err({ code: 'conflict' });
    }
  }
  // A pause that Stripe does not show (never applied, or the schedule was changed back) is
  // written again, whatever the applied state is.
  if (
    status !== 'rejected' &&
    isCoolingOff(pausedUntil, readAt) &&
    snapshot.payoutScheduleInterval !== null &&
    snapshot.payoutScheduleInterval !== 'manual'
  ) {
    await deps.accounts.markRepause(market, sellerId, readAt);
  }
  return ok({
    stored: true, // Nothing was compared without the key, or when Stripe shows no bank account.
    bankCompared: decision.kind !== 'key-missing' && decision.kind !== 'no-account',
  });
}

/**
 * Stripe reports the first bank account of a replacement twice: in the state of the account, and as an
 * event of its own. The second report of the same bank account is no second change.
 */
async function isRecordedReplacement(
  deps: PaymentsDependencies,
  context: CallContext,
  row: ConnectedAccountRecord,
  snapshot: AccountSnapshot,
  type: string,
  decision: HmacDecision,
): Promise<boolean> {
  if (
    type !== 'account.external_account.created' ||
    snapshot.externalAccountCount !== 1 ||
    (decision.kind !== 'same' && decision.kind !== 'restamp')
  ) {
    return false;
  }
  const [last] = await deps.accounts.changesOf(context.market, row.sellerId, 1);
  return last?.id === row.lastChangeId && last?.kind === 'replaced';
}

/**
 * The account left the platform or was closed at Stripe: the stored state ends and the closing is recorded
 * once. `closed`: Stripe shows the account no more, so it can be replaced. `conflict` as in
 * {@link storeAccountRead}.
 */
export async function storeAccountLeft(
  deps: PaymentsDependencies,
  context: CallContext,
  row: ConnectedAccountRecord,
  at: Temporal.Instant,
  closed: boolean,
  eventId: string | null,
): Promise<Result<undefined, { readonly code: 'conflict' }>> {
  const { sellerId, accountRef } = row;
  if (accountRef === null) return ok(undefined);
  const marked = await deps.accounts.markClosed(
    context.market,
    { sellerId, accountRef },
    closed,
    at,
  );
  if (marked !== 'ended') return ok(undefined);
  const change = {
    id: deps.ids.next<'PayoutChange'>(),
    kind: 'closed' as const,
    detectedAt: at,
    coolingOffUntil: null,
    sourceEventId: eventId,
    detectedBy: eventId === null ? ('live-check' as const) : ('webhook' as const),
  };
  const recorded = await deps.accounts.recordChange(
    context.market,
    row.sellerId,
    change,
    row.lastChangeId,
    row.coolingOffUntil,
    at,
  );
  if (recorded === 'conflict') return err({ code: 'conflict' });
  if (recorded === 'recorded') await announceChange(deps, context, row.sellerId, change);
  return ok(undefined);
}
