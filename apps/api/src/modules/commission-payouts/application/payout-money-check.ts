import { ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import { judgePayout, withoutPayout, type FoundDifference } from '../domain/money-check';
import type { Payout } from '../domain/payout';
import { applyUnownedTransfer } from './late-transfer-flow';
import type { PayoutDependencies } from './payout-dependencies';
import type { LateTransfer } from './ports/payout.repository';

// The other half of the seller-transfers check: payments compares Stripe with its own transfers, and
// this compares those transfers with the payouts they were made for.

/** payments' bound on one lookup. */
const AT_ONCE = 100;

/** A transfer the journal misses and the ordinary posting can bring in. */
export interface MissingPosting {
  readonly sellerId: Id<'Seller'>;
  readonly transferExecutionId: Id<'TransferExecution'>;
}

export interface ComparedPayout {
  readonly payoutId: string;
  /** `unknown`: too early to say. */
  readonly differences: readonly FoundDifference[] | 'unknown';
  readonly missing: MissingPosting | null;
}

/** Whose transfer payments says it is; asked only for one behind no payout of ours. */
async function sellerOf(
  deps: PayoutDependencies,
  context: CallContext,
  transferExecutionId: string | null,
): Promise<Id<'Seller'> | null | 'unavailable'> {
  if (transferExecutionId === null) return null;
  const transfer = await deps.payments.transferOf(context, transferExecutionId);
  if (transfer === 'unavailable') return 'unavailable';
  const sellerId = transfer?.sellerId == null ? null : parseId<'Seller'>(transfer.sellerId);
  return sellerId?.ok === true ? sellerId.value : null;
}

/** Compares up to {@link AT_ONCE} payouts, named by their instruction keys. */
async function compareChunk(
  deps: PayoutDependencies,
  context: CallContext,
  keys: readonly string[],
  now: Temporal.Instant,
): Promise<readonly ComparedPayout[] | 'unavailable'> {
  const { market } = context;
  const lookups = await deps.payments.lookup(context, keys);
  if (lookups === 'unavailable') return 'unavailable';
  const ids = keys.flatMap((key): Id<'Payout'>[] => {
    const id = parseId<'Payout'>(key);
    return id.ok ? [id.value] : [];
  });
  const read = await deps.unitOfWork.run<
    { payouts: readonly Payout[]; late: ReadonlyMap<Id<'Payout'>, LateTransfer> },
    never
  >(
    market,
    async () =>
      ok({
        payouts: await deps.payouts.findMany(market, ids),
        late: await deps.payouts.lateTransfersOf(market, ids),
      }),
    { readOnly: true },
  );
  if (!read.ok) return 'unavailable';
  const payouts = new Map<string, Payout>(read.value.payouts.map((row) => [row.id, row]));

  const compared: ComparedPayout[] = [];
  for (const key of keys) {
    const transfer = lookups.find(({ instructionKey }) => instructionKey === key);
    if (transfer === undefined) return 'unavailable';
    const payout = payouts.get(key);
    if (payout === undefined) {
      const { amountMinor, currency } = transfer;
      if (transfer.state !== 'executed' || amountMinor === null || currency === null) {
        compared.push({ payoutId: key, differences: [], missing: null });
        continue;
      }
      const sellerId = await sellerOf(deps, context, transfer.transferExecutionId);
      if (sellerId === 'unavailable') return 'unavailable';
      compared.push({
        payoutId: key,
        differences: [withoutPayout(key, sellerId, { ...transfer, amountMinor, currency })],
        missing: null,
      });
      continue;
    }
    const judged = judgePayout(payout, transfer, read.value.late.get(payout.id) ?? null, now);
    if (judged === 'waiting') {
      compared.push({ payoutId: key, differences: 'unknown', missing: null });
      continue;
    }
    const execution =
      judged.post && transfer.transferExecutionId !== null
        ? parseId<'TransferExecution'>(transfer.transferExecutionId)
        : null;
    compared.push({
      payoutId: key,
      differences: judged.differences,
      missing:
        execution?.ok === true
          ? { sellerId: payout.sellerId, transferExecutionId: execution.value }
          : null,
    });
  }
  return compared;
}

async function compareOnce(
  deps: PayoutDependencies,
  context: CallContext,
  keys: readonly string[],
): Promise<ComparedPayout[] | 'unavailable'> {
  const compared: ComparedPayout[] = [];
  for (let start = 0; start < keys.length; start += AT_ONCE) {
    const chunk = await compareChunk(
      deps,
      context,
      keys.slice(start, start + AT_ONCE),
      deps.clock.now(),
    );
    if (chunk === 'unavailable') return 'unavailable';
    compared.push(...chunk);
  }
  return compared;
}

/**
 * Compares the payouts with payments' transfers. The two are read one after the other, so a payout
 * that moved in between looks different: whatever differs is read a second time, and the second
 * answer counts.
 */
export async function comparePayouts(
  deps: PayoutDependencies,
  context: CallContext,
  instructionKeys: readonly string[],
): Promise<readonly ComparedPayout[] | 'unavailable'> {
  const first = await compareOnce(deps, context, [...new Set(instructionKeys)]);
  if (first === 'unavailable') return 'unavailable';
  const differs = first.filter(({ differences }) => differences.length > 0);
  const second = await compareOnce(
    deps,
    context,
    differs.map(({ payoutId }) => payoutId),
  );
  if (second === 'unavailable') return 'unavailable';
  const settled = new Map(second.map((compared) => [compared.payoutId, compared]));
  return first.map((compared) => settled.get(compared.payoutId) ?? compared);
}

/** Posts a transfer the journal misses, by the rules of 4.11a; false when it has to wait. */
export async function postMissing(
  deps: PayoutDependencies,
  context: CallContext,
  missing: MissingPosting,
): Promise<boolean> {
  const applied = await applyUnownedTransfer(deps, context, { delivery: null, ...missing });
  return applied.ok && applied.value === 'late-posted';
}
