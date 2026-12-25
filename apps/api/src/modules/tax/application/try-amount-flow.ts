import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { commissionShown, computeLineTax, supplyRateFor, type LineTax } from '../domain/line-tax';
import { MAX_RATE_BPS, tableOf, type FieldIssue, type RateTable } from '../domain/rate-version';
import { adminOf, type RateVersionFailure } from './rate-version-flow';
import type { TaxDependencies } from './tax-dependencies';

/** 1,000 million in a currency of two decimals: far above any line, far below a 64-bit overflow. */
const MAX_AMOUNT = 100_000_000_000n;

export interface TriedAmount extends LineTax {
  /** The version, or null for the Market's built-in rates. */
  readonly versionId: Id<'TaxStrategy'> | null;
  /** What the seller pays Mondapac on the line, without any tax on the commission. */
  readonly commission: bigint;
}

export interface TryAmountAnswer {
  /** Under the rates in force now. */
  readonly current: TriedAmount;
  /** Under the version the admin chose; null when none was. */
  readonly chosen: TriedAmount | null;
}

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_RATE_BPS;

const DIGITS = /^\d{1,12}$/;

/**
 * "Try an amount": the tax and the commission of one line of goods, under the rates in force and under
 * a version the admin chose. The same rules as an order's; nothing is stored and no order changes.
 */
export async function tryAmount(
  deps: TaxDependencies,
  context: CallContext,
  input: Readonly<Record<string, unknown>>,
): Promise<Result<TryAmountAnswer, RateVersionFailure>> {
  const { market } = context;
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'tax.unavailable' });

  const { amountMinor, categoryCode, sellerRegistered, commissionRateBps } = input;
  const fields: FieldIssue[] = [];
  const amount =
    typeof amountMinor === 'string' && DIGITS.test(amountMinor) ? BigInt(amountMinor) : null;
  if (amount === null || amount > MAX_AMOUNT) fields.push({ path: 'amountMinor', code: 'range' });
  const category =
    categoryCode === null || settings.categoryCodes.includes(categoryCode as string)
      ? (categoryCode as string | null)
      : undefined;
  if (category === undefined) fields.push({ path: 'categoryCode', code: 'unknown-category' });
  const registered =
    sellerRegistered === null || typeof sellerRegistered === 'boolean'
      ? sellerRegistered
      : undefined;
  if (registered === undefined) fields.push({ path: 'sellerRegistered', code: 'type' });
  if (!isBps(commissionRateBps)) fields.push({ path: 'commissionRateBps', code: 'range' });
  const parsed =
    typeof input.versionId === 'string' ? parseId<'TaxStrategy'>(input.versionId) : null;
  const chosenId = parsed !== null && parsed.ok ? parsed.value : null;
  if (chosenId === null && input.versionId !== null) {
    fields.push({ path: 'versionId', code: 'format' });
  }
  if (
    fields.length > 0 ||
    amount === null ||
    category === undefined ||
    registered === undefined ||
    !isBps(commissionRateBps)
  ) {
    return err({ code: 'validation.failed', fields });
  }

  const now = deps.clock.now();
  const tried = (versionId: Id<'TaxStrategy'> | null, rates: RateTable): TriedAmount => {
    const line = { amount, taxInclusive: settings.pricesIncludeTax };
    const rateBps = supplyRateFor(rates, {
      kind: 'goods',
      categoryCode: category,
      sellerRegistered: registered,
    });
    return {
      versionId,
      ...computeLineTax(line, rateBps),
      commission: commissionShown(line, rateBps, commissionRateBps),
    };
  };
  return deps.unitOfWork.run<TryAmountAnswer, RateVersionFailure>(
    market,
    async () => {
      const inForce = await deps.versions.inForceAt(market, now).catch(() => 'damaged' as const);
      const rates =
        inForce === 'damaged'
          ? null
          : inForce === null
            ? settings.builtIn
            : tableOf(inForce, settings.builtIn);
      if (rates === null || inForce === 'damaged') return err({ code: 'tax.unavailable' });
      const current = tried(inForce?.id ?? null, rates);
      if (chosenId === null) return ok({ current, chosen: null });
      const chosen = await deps.versions.find(market, chosenId);
      if (chosen === null) return err({ code: 'tax.rate-version-not-found' });
      const chosenRates = tableOf(chosen, settings.builtIn);
      if (chosenRates === null) return err({ code: 'tax.unavailable' });
      return ok({ current, chosen: tried(chosen.id, chosenRates) });
    },
    { readOnly: true },
  );
}
