import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { lineCommission } from '../../commission-payouts';
import type { QuoteRequest, QuoteResult } from '../contracts/promotions.facade';
import type { CustomerFacts } from '../domain/calculation/types';
import {
  checkDraft,
  parseDraft,
  withMarketDefaults,
  type PromotionRecord,
} from '../domain/promotion';
import { adminAccountId } from './caller';
import type { PromotionsFailure } from './failures';
import { collectionIssues, factsInside, readGoodsFacts } from './goods-facts';
import { activeSettings } from './market-switch';
import type { BatchCodeRecord } from './ports/batch-code.repository';
import type { PromotionsDependencies } from './promotions-dependencies';
import { checkQuoteShape, loadCart, priceCart } from './quote-flow';

// "Try a cart" of the admin form: the cart priced with a promotion that is not saved. The same
// checks as a create, then the same calculation as checkout, with the draft standing among the
// live promotions of the Market. Nothing is written.

export interface DraftPreview {
  readonly promotionId: string;
  readonly limitedByCommission: boolean;
  readonly commissionRateBps: number;
}

export interface PreviewResult extends QuoteResult {
  /** Null when the cart was priced without a draft. */
  readonly draft: DraftPreview | null;
}

/** What a generated code of a draft is called while it is tried (no real code is made). */
const TRIED_CODE = 'TRIED-CODE';
/** As in checkout: the commission moves with the sellers' shares, which the quote answers. */
const ATTEMPTS = 5;

export async function quoteDraft(
  deps: PromotionsDependencies,
  context: CallContext,
  input: {
    readonly request: QuoteRequest;
    readonly customer: CustomerFacts | null;
    readonly promotion: unknown;
    readonly promotionId: unknown;
    /**
     * Products of the cart that stand for the goods of the draft's categories, brands or
     * collections (the form tries a promotion without naming a real product).
     */
    readonly insideProductIds: readonly Id<'Product'>[];
  },
): Promise<Result<PreviewResult, PromotionsFailure>> {
  const accountId = adminAccountId(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const taxRateBps = settings.provisionalTaxRateBps;
  const commissionRateBps = await deps.generalCommission.rateBps(context);
  if (taxRateBps === null || commissionRateBps === null) {
    return err({ code: 'promotions.unavailable' });
  }

  const { request } = input;
  const shape = checkQuoteShape(deps, context, request);
  if (shape.issues.length > 0) return err({ code: 'validation.failed', fields: shape.issues });
  let editedId: Id<'Promotion'> | null = null;
  if (input.promotionId !== undefined && input.promotionId !== null) {
    const id =
      typeof input.promotionId === 'string' ? parseId<'Promotion'>(input.promotionId) : null;
    if (id === null || !id.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'promotionId', code: 'value' }] });
    }
    editedId = id.value;
  }
  const refuse = (issues: readonly { path: string; code: string }[]): PromotionsFailure => ({
    code: 'validation.failed',
    fields: issues.map(({ path, code }) => ({
      path: path === '' ? 'promotion' : `promotion.${path}`,
      code,
    })),
  });
  const parsed = parseDraft(input.promotion);
  if (!parsed.ok) return err(refuse(parsed.error));
  const draft = withMarketDefaults(parsed.value, settings.rules);
  const issues = checkDraft(draft, { kind: 'platform' }, settings.rules);
  if (issues.length > 0) return err(refuse(issues));
  const collections = await collectionIssues(deps, context, draft);
  if (collections === null) return err({ code: 'promotions.unavailable' });
  if (collections.length > 0) return err(refuse(collections));

  const now = deps.clock.now();
  const record: PromotionRecord = {
    ...draft,
    // Tried as it is while it runs, like its dates: not whether it runs at this minute.
    hours: null,
    id: editedId ?? deps.ids.next<'Promotion'>(),
    status: 'ACTIVE',
    ownerSellerId: null,
    currency: settings.currency,
    priorApproved: true,
    pausedBy: null,
    createdByAccountId: accountId,
    createdAt: now,
    updatedAt: now,
  };
  const code = record.type === 'BATCH_CODE' ? TRIED_CODE : record.code;
  const sellers = [...new Set(request.lines.map((line) => line.sellerId))].sort();

  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      if (editedId !== null) {
        const stored = await deps.promotions.find(context.market, editedId);
        // A seller's promotion is not the admin's to edit, so it is not theirs to try either.
        if (stored === null || stored.ownerSellerId !== null) return ok(null);
      }
      const cart = await loadCart(deps, context, request, settings, now, null, false);
      const usage = await deps.promotions.usageOf(context.market, [record.id]);
      return ok({ cart, usage });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'promotions.unavailable' });
  if (read.value === null) return err({ code: 'promotions.not-found' });
  const { cart, usage } = read.value;

  const found: BatchCodeRecord | null =
    record.type === 'BATCH_CODE'
      ? { promotionId: record.id, maxUses: 1, maxUsesPerAccount: 1, uses: 0 }
      : null;
  const records = [
    // The saved version of the draft, and a live promotion with the same code, make way for it.
    ...cart.records.filter(
      (other) => other.id !== record.id && (record.code === null || other.code !== record.code),
    ),
    record,
  ];
  const loaded = {
    ...cart,
    records,
    found,
    usage: new Map([...cart.usage, ...usage]),
    optIns: new Map([...cart.optIns, [record.id, sellers] as const]),
  };
  const flash = records.filter((other) => other.type === 'FLASH_SALE').map((other) => other.id);
  const counted = flash.length === 0 ? null : await deps.flashSales.soldUnits(context, flash);
  // A flash sale that is not saved has sold nothing.
  const sold = editedId === null ? new Map([...(counted ?? []), [record.id, 0] as const]) : counted;

  const groups = new Map([
    ...(await readGoodsFacts(
      deps,
      context,
      request.lines.map((line) => line.productId),
      records,
    )),
    ...factsInside(record, input.insideProductIds),
  ]);

  const price = (orderCommission: bigint) =>
    priceCart(
      { ...request, code, orderCommission: money(orderCommission, settings.currency) },
      settings,
      loaded,
      sold,
      input.customer,
      groups,
      code,
    );
  const commissionOf = (shares: ReadonlyMap<string, bigint>): bigint =>
    request.lines.reduce(
      (sum, line) =>
        sum +
        lineCommission({
          amount: line.unitPrice.amount * BigInt(line.quantity) - (shares.get(line.id) ?? 0n),
          taxInclusive: settings.pricesIncludeTax,
          taxBps: taxRateBps,
          rateBps: commissionRateBps,
        }).commission,
      0n,
    );

  let orderCommission = commissionOf(new Map());
  let quoted = price(orderCommission);
  for (let attempt = 1; attempt < ATTEMPTS && quoted.ok; attempt += 1) {
    const next = commissionOf(
      new Map(
        quoted.value.lines.map((line) => [
          line.lineId,
          line.allocations.reduce((sum, part) => sum + part.sellerShare, 0n),
        ]),
      ),
    );
    if (next === orderCommission) break;
    orderCommission = next;
    quoted = price(orderCommission);
  }
  if (!quoted.ok) return quoted;

  // The same cart with room for every discount: a larger one means the commission held it back.
  const goods = request.lines.reduce(
    (sum, line) => sum + line.unitPrice.amount * BigInt(line.quantity),
    0n,
  );
  const free = price(goods);
  const taken = (result: QuoteResult) =>
    result.applied.find((applied) => applied.promotionId === record.id)?.amount ?? 0n;
  return ok({
    ...quoted.value,
    draft: {
      promotionId: record.id,
      limitedByCommission: free.ok && taken(free.value) > taken(quoted.value),
      commissionRateBps,
    },
  });
}
