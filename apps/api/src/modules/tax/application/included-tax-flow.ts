import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { IncludedTaxAnswer } from '../contracts/tax-preview.facade';
import type { TaxFailure } from '../contracts/tax.facade';
import { computeLineTax, type TaxStrategyParams } from '../domain/strategy';
import type { TaxDependencies } from './tax-dependencies';

const MAX_LINES = 200;
/** As in `calculateTax`: every amount stays a plain money value. */
const MAX_AMOUNT = 2n ** 53n - 1n;

/**
 * The tax inside the given tax-inclusive lines, as one sum, under the Market's strategy in force
 * (the active one, else the built-in strategy); a line of a seller who is not registered holds
 * none. Each line is worked out and rounded by the
 * same rule as `calculateTax`, so the sum equals the checkout's for the same lines. Refuses rather
 * than guesses, and names no amount or code in a log.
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

  const registrations = await deps.registrations.at(
    context,
    lines.map((line) => line.sellerId),
    deps.clock.now(),
  );
  if (registrations === null) return err({ code: 'tax.seller-registration-unavailable' });

  return deps.unitOfWork.run<IncludedTaxAnswer, TaxFailure>(
    context.market,
    async () => {
      let active;
      try {
        active = await deps.strategies.findActive(context.market);
      } catch {
        // A damaged stored strategy: the tax must not be guessed.
        return err({ code: 'tax.unavailable' } as const);
      }
      const params: TaxStrategyParams = active?.params ?? settings.builtIn;
      return ok({
        tax: lines.reduce(
          (sum, line) =>
            sum + computeLineTax(line, params, registrations.get(line.sellerId)!.registered).tax,
          0n,
        ),
      });
    },
    { readOnly: true },
  );
}
