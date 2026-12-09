import { Logger } from '@nestjs/common';
import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { PRICING_PRICE_EDIT } from '../../contracts/permissions';
import { priceAmount } from '../../domain/price-amount';
import type { PriceSeries } from '../../domain/price-series';
import { PRICE_PREVIEW_LIMITS, PRICE_PREVIEW_SELLER_LIMITS } from '../../domain/write-rate-limits';
import { isActingAsSession } from '../acting-as';
import type { OfferSellUnitsSource, PricedOfferView } from '../ports/offer-sell-units';
import type { PriceSeriesRepository } from '../ports/price-series.repository';
import type { PricingPolicyProvider } from '../ports/pricing-policy-provider';
import {
  gatherVariantReference,
  referenceFor,
  type FirstPriceReferencePorts,
  type VariantReference,
} from '../reference/variant-reference';
import { decideRegularPrice } from '../regular-price-decision';
import {
  reserveWriteAllowance,
  type WriteAllowanceDependencies,
  type WriteThrottled,
} from '../write-allowance';
import { MINOR_UNITS, refusalCause } from './set-regular-price.use-case';

/** At most one page of a change set (seller assistant design v5 section 10). */
export const MAX_PREVIEW_LINES = 50;

export interface PreviewRegularPricesInput {
  /** `[{ offerId, variantId, amount }]`; checked here, so the route passes the body as it came. */
  readonly lines: unknown;
}

/**
 * What saving this price now would do: `accepted` (in force now), `held` (waits for review: a jump
 * beyond the Market's threshold, or a first price outside the band around the Variant's
 * reference), `unchanged` (equals the price in force; a pending change would be cancelled), or
 * `refused` with the refusal code the save would answer.
 */
export type PreviewOutcome = 'accepted' | 'held' | 'unchanged' | 'refused';

export type PreviewRefusalCode =
  | 'pricing.offer-not-found'
  | 'pricing.amount-out-of-range'
  | 'pricing.currency-mismatch'
  | 'pricing.series-retired'
  | 'pricing.regular-not-above-special';

export interface RegularPricePreviewLine {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly outcome: PreviewOutcome;
  /** Only with `refused`. */
  readonly code: PreviewRefusalCode | null;
  /**
   * The stored series version the preview was measured on (what the save sends as
   * `expectedVersion`), or null when the Variant has no price series yet. Null too for a line
   * refused as `pricing.offer-not-found`, so a refusal never tells whether a series exists.
   */
  readonly seriesVersion: number | null;
}

export interface RegularPricePreviews {
  readonly lines: readonly RegularPricePreviewLine[];
}

export type PreviewRegularPricesFailure =
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  | { readonly code: 'access.denied' }
  | { readonly code: 'pricing.acting-as-refused' }
  | WriteThrottled;

export interface PreviewRegularPricesDependencies extends WriteAllowanceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly series: PriceSeriesRepository;
  readonly offers: OfferSellUnitsSource;
  readonly policies: PricingPolicyProvider;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** R4 (ADR-0051), as in `pricing.set-regular-price`: absent only in unit tests of the jumps. */
  readonly reference?: FirstPriceReferencePorts;
}

interface ParsedLine {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly amountMinor: bigint;
}

const LINE_KEYS = ['amount', 'offerId', 'variantId'];

/**
 * `pricing.preview-regular-prices` (seller assistant phase 1, PR 4a; design v5 sections 3, 10 and
 * 12). For up to {@link MAX_PREVIEW_LINES} regular prices of the acting seller's own Offers, what
 * `pricing.set-regular-price` would answer if each were saved now on its own: the same input
 * checks, the same ownership rule and the same domain path ({@link decideRegularPrice}), run on
 * series that are read and never stored. Writes no price, no audit row and no event; the only row
 * it writes is the rate counter.
 *
 * Rule `permissions [pricing.price.edit]` (the save's own), approved sellers only, refused in an
 * acting-as session. Anti-probing (design 12, ACCC; Hassan): a first price's "held" tells whether
 * it lies outside the band around other businesses' median, so every LINE is counted, before any
 * Offer is read, against a preview allowance per account and per seller apart from the write
 * allowance. An Offer that is unknown, another seller's or another Market's, deleted, or a Variant
 * it does not sell all answer the same `pricing.offer-not-found` on that line. Never Cost.
 */
export class PreviewRegularPrices extends UseCase<
  PreviewRegularPricesInput,
  RegularPricePreviews,
  PreviewRegularPricesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'pricing.preview-regular-prices',
    rule: { kind: 'permissions', allOf: [PRICING_PRICE_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('PreviewRegularPrices');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PreviewRegularPricesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PreviewRegularPricesInput,
  ): Promise<Result<RegularPricePreviews, PreviewRegularPricesFailure>> {
    const { actor, market } = context;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'seller' ||
      actor.sellerId === null
    ) {
      return err({ code: 'access.denied' });
    }
    if (isActingAsSession(actor)) {
      this.log('pricing.preview-regular-prices.acting-as-refused', context, {});
      return err({ code: 'pricing.acting-as-refused' });
    }
    const parsed = parseLines(input?.lines);
    if (!parsed.ok) return parsed;
    const lines = parsed.value;
    const sellerId = actor.sellerId;

    // Every line counts, refused or not, before any Offer is read (anti-probing).
    for (const [key, limits] of [
      [actor.accountId, PRICE_PREVIEW_LIMITS],
      [sellerId as unknown as Id<'Account'>, PRICE_PREVIEW_SELLER_LIMITS],
    ] as const) {
      const allowed = await reserveWriteAllowance(this.deps, context, key, limits, lines.length);
      if (!allowed.ok) {
        this.#logger.warn({
          msg: 'pricing.preview-regular-prices.throttled',
          sellerId,
          accountId: actor.accountId,
          lines: lines.length,
          retryAfterSeconds: allowed.error.retryAfterSeconds,
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        return allowed;
      }
    }

    const offers = await this.deps.offers.sellUnitsOf(context, [
      ...new Set(lines.map((line) => line.offerId)),
    ]);

    // One read-only unit for every stored series of the lines the save would get to.
    const owned = lines.map((line) => {
      const offer = offers.get(line.offerId) ?? null;
      return refusalCause(offer, sellerId, line.variantId) === null ? offer : null;
    });
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const found: (PriceSeries | null)[] = [];
        for (const [index, line] of lines.entries()) {
          found.push(
            owned[index] === null
              ? null
              : await this.deps.series.findByKey(market, {
                  offerId: line.offerId,
                  variantId: line.variantId,
                }),
          );
        }
        return ok(found);
      },
      { readOnly: true },
    );
    if (!read.ok) throw new Error('pricing.preview-regular-prices: the read unit failed');

    const now = this.deps.clock.now();
    const taxInclusive = this.deps.policies.pricesIncludeTax(market);
    const references = new Map<string, Promise<VariantReference>>();
    const answers: RegularPricePreviewLine[] = [];
    for (const [index, line] of lines.entries()) {
      const offer = owned[index] ?? null;
      const found = read.value[index] ?? null;
      answers.push(
        offer === null || (found !== null && found.state.sellerId !== offer.sellerId)
          ? refused(line, 'pricing.offer-not-found', null)
          : await this.preview(
              context,
              line,
              offer,
              found,
              sellerId,
              now,
              taxInclusive,
              references,
            ),
      );
    }
    this.log('pricing.preview-regular-prices.done', context, {
      lines: answers.length,
      accepted: answers.filter((a) => a.outcome === 'accepted').length,
      held: answers.filter((a) => a.outcome === 'held').length,
      refused: answers.filter((a) => a.outcome === 'refused').length,
    });
    return ok({ lines: answers });
  }

  /** One owned line: the save's amount check, R4's reference for a first price, the domain path. */
  private async preview(
    context: CallContext,
    line: ParsedLine,
    offer: PricedOfferView,
    found: PriceSeries | null,
    sellerId: Id<'Seller'>,
    now: ReturnType<Clock['now']>,
    taxInclusive: boolean,
    references: Map<string, Promise<VariantReference>>,
  ): Promise<RegularPricePreviewLine> {
    const { market } = context;
    const version = found?.persistedVersion ?? null;
    const policy = this.deps.policies.forOffer(market, line.offerId);
    // The amount is in the Market's currency (the preview takes no currency of its own).
    const amount = priceAmount(money(line.amountMinor, policy.currency), policy);
    if (!amount.ok) return refused(line, amount.error.code, version);

    let measured: VariantReference | null = null;
    const reference = this.deps.reference;
    if ((found === null || !found.hasPrice) && reference !== undefined) {
      // Read outside any unit, once per Variant of the request (as the save reads it).
      const key = `${offer.productId}|${line.variantId}`;
      let pending = references.get(key);
      if (pending === undefined) {
        pending = gatherVariantReference(
          {
            unitOfWork: this.deps.unitOfWork,
            offers: this.deps.offers,
            clock: this.deps.clock,
            reference,
          },
          context,
          { productId: offer.productId, variantId: line.variantId },
        ).then((gathered) => referenceFor(gathered, sellerId));
        references.set(key, pending);
      }
      measured = await pending;
    }

    const decided = decideRegularPrice({
      market,
      found,
      offer,
      offerId: line.offerId,
      variantId: line.variantId,
      amount: amount.value,
      policy,
      accountId: (context.actor as { readonly accountId: Id<'Account'> }).accountId,
      taxInclusive,
      now,
      ids: this.deps.ids,
      measured,
    });
    if (!decided.ok) {
      if (decided.error.code === 'pricing.policy-market-mismatch') {
        throw new Error('pricing.preview-regular-prices: the policy is of another Market');
      }
      return refused(line, decided.error.code, version);
    }
    const kind = decided.value.outcome.kind;
    return {
      offerId: line.offerId,
      variantId: line.variantId,
      outcome: kind === 'held' ? 'held' : kind,
      code: null,
      seriesVersion: version,
    };
  }

  /** Ids, codes and counts only: never an amount (P 12.3). */
  private log(msg: string, context: CallContext, fields: Record<string, string | number>): void {
    const actor = context.actor;
    this.#logger.log({
      msg,
      ...fields,
      ...(actor.kind === 'authenticated' ? { accountId: actor.accountId } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}

function refused(
  line: ParsedLine,
  code: PreviewRefusalCode,
  seriesVersion: number | null,
): RegularPricePreviewLine {
  return {
    offerId: line.offerId,
    variantId: line.variantId,
    outcome: 'refused',
    code,
    seriesVersion,
  };
}

/**
 * The body's lines: 1 to {@link MAX_PREVIEW_LINES} closed objects of an Offer id, a Variant id
 * and an amount in minor units (the save's own format), each (Offer, Variant) once.
 */
function parseLines(
  value: unknown,
): Result<ParsedLine[], Extract<PreviewRegularPricesFailure, { code: 'validation.failed' }>> {
  if (!Array.isArray(value)) {
    return err({ code: 'validation.failed', fields: [{ path: 'lines', code: 'format' }] });
  }
  if (value.length < 1 || value.length > MAX_PREVIEW_LINES) {
    return err({ code: 'validation.failed', fields: [{ path: 'lines', code: 'size' }] });
  }
  const fields: { path: string; code: string }[] = [];
  const lines: ParsedLine[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of (value as unknown[]).entries()) {
    const path = `lines.${index}`;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      fields.push({ path, code: 'format' });
      continue;
    }
    const entry = raw as Record<string, unknown>;
    // As the closed body of the save: at most ten unknown keys named, each cut and made printable.
    for (const key of Object.keys(entry).sort().slice(0, 10)) {
      if (!LINE_KEYS.includes(key)) {
        const shown = Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '\uFFFD');
        fields.push({ path: `${path}.${shown}`, code: 'unknown-field' });
      }
    }
    const offerId = parseId<'Offer'>(typeof entry.offerId === 'string' ? entry.offerId : '');
    if (!offerId.ok) fields.push({ path: `${path}.offerId`, code: 'format' });
    const variantId = parseId<'Variant'>(
      typeof entry.variantId === 'string' ? entry.variantId : '',
    );
    if (!variantId.ok) fields.push({ path: `${path}.variantId`, code: 'format' });
    const amount = entry.amount;
    const amountOk = typeof amount === 'string' && MINOR_UNITS.test(amount);
    if (!amountOk) fields.push({ path: `${path}.amount`, code: 'format' });
    if (!offerId.ok || !variantId.ok || !amountOk) continue;
    const key = `${offerId.value}|${variantId.value}`;
    if (seen.has(key)) {
      fields.push({ path, code: 'duplicate' });
      continue;
    }
    seen.add(key);
    lines.push({
      offerId: offerId.value,
      variantId: variantId.value,
      amountMinor: BigInt(amount),
    });
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  return ok(lines);
}
