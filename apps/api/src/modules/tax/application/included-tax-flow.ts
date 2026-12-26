import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { IncludedTaxAnswer } from '../contracts/tax-preview.facade';
import type { TaxFailure } from '../contracts/tax.facade';
import { computeLineTax, supplyRateFor } from '../domain/line-tax';
import { ratesInForce } from './rates-in-force';
import type { TaxDependencies } from './tax-dependencies';

const MAX_LINES = 200;
/** As in `calculateTax`: every amount stays a plain money value. */
const MAX_AMOUNT = 2n ** 53n - 1n;

/**
 * The tax inside the given tax-inclusive lines, as one sum, under the Market's rates in force; a
 * line of a seller who is not registered holds none. Each line is worked out and rounded by the same
 * rule as `calculateTax`, so the sum equals the checkout's for the same lines. Refuses rather than
 * guesses, and names no amount or code in a log.
 */
export async function includedTax(
  deps: TaxDependencies,
  context: CallContext,
  input: { readonly lines: unknown },
): Promise<Result<IncludedTaxAnswer, TaxFailure>> {
  const raw = input?.lines;
  if (!Array.isArray(raw) || raw.length > MAX_LINES) {
    return err({ code: 'validation.failed', fields: [{ path: 'lines', code: 'range' }] });
  }
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'tax.unavailable' });

  const fields: { path: string; code: string }[] = [];
  const lines = raw.map((line: Record<string, unknown> | null, index) => {
    const amount = line?.amount;
    if (typeof amount !== 'bigint' || amount < 0n || amount > MAX_AMOUNT) {
      fields.push({ path: `lines.${index}.amount`, code: 'range' });
    }
    const code = line?.categoryCode;
    if (typeof code !== 'string' || !settings.categoryCodes.includes(code)) {
      fields.push({ path: `lines.${index}.categoryCode`, code: 'unknown-category' });
    }
    const seller = typeof line?.sellerId === 'string' ? parseId<'Seller'>(line.sellerId) : null;
    if (seller === null || !seller.ok) {
      fields.push({ path: `lines.${index}.sellerId`, code: 'format' });
    }
    return {
      amount: amount as bigint,
      taxInclusive: true,
      categoryCode: code as string,
      sellerId: line?.sellerId as Id<'Seller'>,
    };
  });
  if (fields.length > 0) return err({ code: 'validation.failed', fields });

  const now = deps.clock.now();
  const registrations = await deps.registrations.at(
    context,
    lines.map((line) => line.sellerId),
    now,
  );
  if (registrations === null) return err({ code: 'tax.seller-registration-unavailable' });

  const inForce = await ratesInForce(deps, context.market, settings, now);
  if (!inForce.ok) return inForce;
  const { rates } = inForce.value;
  return ok({
    tax: lines.reduce((sum, { categoryCode, sellerId, ...line }) => {
      const sellerRegistered = registrations.get(sellerId)!.registered;
      const rateBps = supplyRateFor(rates, { kind: 'goods', categoryCode, sellerRegistered });
      return sum + computeLineTax(line, rateBps).tax;
    }, 0n),
  });
}
