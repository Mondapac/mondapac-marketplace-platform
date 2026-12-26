import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type {
  CategoryRatesAnswer,
  TaxAnswer,
  TaxFailure,
  TaxSupplier,
} from '../contracts/tax.facade';
import { computeLineTax, supplyRateFor, type TaxStrategyParams } from '../domain/strategy';
import { isActingAsSession } from './acting-as';
import type { TaxDependencies } from './tax-dependencies';

// The tax of order lines under the Market's strategy in force (the active one, else the built-in
// strategy of the Market file). Only checkout calls this, as the signed-in customer; the caller
// freezes the answer on the order, so a later change of strategy or registration never touches a
// placed order. Who is registered is read here, through `sellers`, outside the unit (ADR-0073 2.8).

/** The supplier a caller named, or null when it is not one. */
function parseSupplier(raw: unknown): TaxSupplier | null {
  const supplier = raw as { kind?: unknown; sellerId?: unknown } | null | undefined;
  if (supplier?.kind === 'platform') return { kind: 'platform' };
  if (supplier?.kind !== 'seller' || typeof supplier.sellerId !== 'string') return null;
  const sellerId = parseId<'Seller'>(supplier.sellerId);
  return sellerId.ok ? { kind: 'seller', sellerId: sellerId.value } : null;
}

const MAX_LINES = 200;
/** Keeps every amount a plain money value (and gross, at most 1.5 times it, inside a BIGINT). */
const MAX_AMOUNT = 2n ** 53n - 1n;

export async function calculateTax(
  deps: TaxDependencies,
  context: CallContext,
  input: { readonly lines: unknown },
): Promise<Result<TaxAnswer, TaxFailure>> {
  const caller = context.actor;
  if (caller.kind !== 'authenticated' || caller.population !== 'customer') {
    return err({ code: 'access.denied' });
  }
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
    if (typeof line?.taxInclusive !== 'boolean') {
      fields.push({ path: `lines.${index}.taxInclusive`, code: 'type' });
    }
    const code = line?.categoryCode;
    if (code !== null && !(typeof code === 'string' && settings.categoryCodes.includes(code))) {
      fields.push({ path: `lines.${index}.categoryCode`, code: 'unknown-category' });
    }
    const supplier = parseSupplier(line?.supplier);
    if (supplier === null) fields.push({ path: `lines.${index}.supplier`, code: 'type' });
    return {
      supplier: supplier!,
      amount: amount as bigint,
      taxInclusive: line?.taxInclusive as boolean,
      categoryCode: code as string | null,
    };
  });
  if (fields.length > 0) return err({ code: 'validation.failed', fields });

  const sellerIds = new Set<Id<'Seller'>>();
  for (const { supplier } of lines) {
    if (supplier.kind === 'seller') sellerIds.add(supplier.sellerId);
  }
  const registrations = await deps.registrations.at(context, [...sellerIds], deps.clock.now());
  if (registrations === null) return err({ code: 'tax.seller-registration-unavailable' });

  return deps.unitOfWork.run<TaxAnswer, TaxFailure>(
    context.market,
    async () => {
      let active;
      try {
        active = await deps.strategies.findActive(context.market);
      } catch {
        // A damaged stored strategy: tax must not be guessed, so the caller fails closed.
        return err({ code: 'tax.unavailable' } as const);
      }
      const params: TaxStrategyParams = active?.params ?? settings.builtIn;
      return ok({
        strategyId: active?.id ?? null,
        lines: lines.map(({ supplier, ...line }) =>
          computeLineTax(
            line,
            params,
            supplier.kind === 'seller' ? registrations.get(supplier.sellerId)!.registered : null,
          ),
        ),
        registrations,
      });
    },
    { readOnly: true },
  );
}

const MAX_CODES = 200;

/**
 * The rate of each tax category code (null = a line in no category) under the Market's strategy in
 * force now, for goods the signed-in seller sells: 0 for every code when that seller is not
 * registered. Rates only: no amount is taken or worked out. For a seller's preview of what a sale
 * would leave it (pricing and promotions, with commission-payouts); the codes come from the catalog
 * on the server and the seller from the session, never from a request. An unknown code is refused,
 * as `calculateTax` refuses it, so a preview fails closed rather than guessing a rate.
 */
export async function categoryRates(
  deps: TaxDependencies,
  context: CallContext,
  input: { readonly codes: unknown },
): Promise<Result<CategoryRatesAnswer, TaxFailure>> {
  const caller = context.actor;
  // A rate belongs to a seller's goods, so only a seller asks. An acting-as session (an admin
  // signed in as a seller) is refused, as commission-payouts' own preview refuses it.
  if (
    caller.kind !== 'authenticated' ||
    caller.population !== 'seller' ||
    caller.sellerId === null ||
    isActingAsSession(caller)
  ) {
    return err({ code: 'access.denied' });
  }
  const raw = input?.codes;
  if (!Array.isArray(raw) || raw.length > MAX_CODES) {
    return err({ code: 'validation.failed', fields: [{ path: 'codes', code: 'range' }] });
  }
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'tax.unavailable' });
  const fields: { path: string; code: string }[] = [];
  const codes = raw.map((code: unknown, index) => {
    if (code !== null && !(typeof code === 'string' && settings.categoryCodes.includes(code))) {
      fields.push({ path: `codes.${index}`, code: 'unknown-category' });
    }
    return code as string | null;
  });
  if (fields.length > 0) return err({ code: 'validation.failed', fields });

  const { sellerId } = caller;
  const registrations = await deps.registrations.at(context, [sellerId], deps.clock.now());
  if (registrations === null) return err({ code: 'tax.seller-registration-unavailable' });
  const { registered } = registrations.get(sellerId)!;

  return deps.unitOfWork.run<CategoryRatesAnswer, TaxFailure>(
    context.market,
    async () => {
      let active;
      try {
        active = await deps.strategies.findActive(context.market);
      } catch {
        return err({ code: 'tax.unavailable' } as const);
      }
      const params: TaxStrategyParams = active?.params ?? settings.builtIn;
      return ok({
        ratesBps: codes.map((code) => supplyRateFor(params, code, registered)),
      });
    },
    { readOnly: true },
  );
}
