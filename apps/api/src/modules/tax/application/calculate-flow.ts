import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type {
  CategoryRatesAnswer,
  TaxAnswer,
  TaxFailure,
  TaxSupplier,
} from '../contracts/tax.facade';
import { computeLineTax, supplyRateFor } from '../domain/line-tax';
import { isActingAsSession } from './acting-as';
import { commissionTaxTerms } from './commission-tax-terms';
import { ownRegistrationAt } from './own-registration-flow';
import { ratesInForce } from './rates-in-force';
import type { TaxDependencies } from './tax-dependencies';

// The tax of order lines under the Market's rates in force (the version that has started, else the
// built-in rates of the Market file). Only checkout calls this, as the signed-in customer; the caller
// freezes the answer on the order, so a later version or registration never touches a
// placed order. Which seller is registered is read here, through `sellers`, outside the unit (ADR-0073 2.8).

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
  const now = deps.clock.now();
  const registrations = await deps.registrations.at(context, [...sellerIds], now);
  if (registrations === null) return err({ code: 'tax.seller-registration-unavailable' });

  const inForce = await ratesInForce(deps, context.market, settings, now);
  if (!inForce.ok) return inForce;
  const { versionId, rates } = inForce.value;
  const own = await ownRegistrationAt(deps, context, now);
  if (!own.ok) return own;
  const commission = await commissionTaxTerms(deps, context, own.value.registered, rates);
  if (!commission.ok) return commission;
  return ok({
    strategyId: versionId,
    lines: lines.map(({ supplier, categoryCode, ...line }) =>
      computeLineTax(
        line,
        supplyRateFor(
          rates,
          supplier.kind === 'platform'
            ? { kind: 'platform-delivery' }
            : {
                kind: 'goods',
                categoryCode,
                sellerRegistered: registrations.get(supplier.sellerId)!.registered,
              },
        ),
      ),
    ),
    registrations,
    own: own.value,
    commission: commission.value,
  });
}

const MAX_CODES = 200;

/**
 * The rate of each tax category code (null = a line in no category) under the Market's rates in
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
  const now = deps.clock.now();
  const registrations = await deps.registrations.at(context, [sellerId], now);
  if (registrations === null) return err({ code: 'tax.seller-registration-unavailable' });
  const { registered } = registrations.get(sellerId)!;

  const inForce = await ratesInForce(deps, context.market, settings, now);
  if (!inForce.ok) return inForce;
  const { rates } = inForce.value;
  return ok({
    ratesBps: codes.map((categoryCode) =>
      supplyRateFor(rates, { kind: 'goods', categoryCode, sellerRegistered: registered }),
    ),
  });
}
