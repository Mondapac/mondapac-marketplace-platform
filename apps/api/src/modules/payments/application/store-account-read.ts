import { err, ok, type Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { PayoutChangeRecorded } from '../domain/audit';
import { statusOf, type AccountSnapshot } from '../domain/connected-account';
import {
  coolingOffAfter,
  isCoolingOff,
  isExternalAccountEvent,
  kindOf,
  type ChangeKind,
} from '../domain/payout-change';
import { decideHmac } from './external-account-check';
import type { PaymentsDependencies } from './payments-dependencies';
import type { ConnectedAccountRecord } from './ports/connected-account-store';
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
 * and a pause Stripe does not show. The one way a read is stored, whoever asked for it. `conflict`:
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
  const applied = await deps.accounts.applyRead(
    market,
    sellerId,
    snapshot,
    statusOf(snapshot, row.status),
    readAt,
  );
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
  if (decision.kind === 'key-missing' && row.externalAccountHmac !== null) {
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
      coolingOffUntil: kind === 'initial' ? null : until,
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
      pausedUntil = until;
      await deps.audit.record(
        context,
        PayoutChangeRecorded.entry(sellerId as Id<'Seller'>, {
          after: { changeId, kind, coolingOffUntil: change.coolingOffUntil },
        }),
      );
    }
    return recorded;
  };
  let hmacWritten = false;
  if (source.kind === 'webhook' && isExternalAccountEvent(source.type)) {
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
