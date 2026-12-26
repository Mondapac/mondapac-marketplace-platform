import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { openCodeTry, type CodeTry } from '../contracts/code-tries';
import type { CodeRefusalReason } from '../contracts/promotions.facade';
import {
  CODE_TYPES,
  normaliseCode,
  type PromotionRecord,
  taxAllowsPromotion,
} from '../domain/promotion';
import type { SavedCodeRecord } from '../domain/saved-code';
import { checkoutCustomerOf } from './caller';
import { codeRefusalOf } from './code-answer';
import { myCouponsOf, type MyCoupon } from './coupon-flow';
import type { PromotionsFailure } from './failures';
import { activeSettings, isStillActive } from './market-switch';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';

// Adding a code to the customer's account (marketing phase 1, PR 1.2). What is refused, and how it
// is said, follows the cart: a clear reason for a public code only, one answer for all the rest.

export interface SaveCodeInput {
  readonly code?: unknown;
  /** Where the request comes from, for the attempt limit; null when it is not known. */
  readonly clientOrigin?: string | null;
}

/** The code in the customer's list, or why it was not added. */
export type SaveCodeAnswer =
  | { readonly coupon: MyCoupon; readonly refusal: null }
  | { readonly coupon: null; readonly refusal: CodeRefusalReason };

const refused = (refusal: CodeRefusalReason): SaveCodeAnswer => ({ coupon: null, refusal });

/**
 * Adds the code to the signed-in customer's account. Every call is one try of a code, counted with
 * the tries of the cart and of Pay, and only a wrong one stays counted. A counter that cannot be
 * read refuses the call (fail closed).
 */
export async function saveCode(
  deps: PromotionsDependencies,
  context: CallContext,
  input: SaveCodeInput,
): Promise<Result<SaveCodeAnswer, PromotionsFailure>> {
  const accountId = checkoutCustomerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const text = typeof input?.code === 'string' ? input.code.trim() : '';
  if (!/^[\x21-\x7e]{1,64}$/.test(text)) {
    return err({ code: 'validation.failed', fields: [{ path: 'code', code: 'value' }] });
  }
  let attempt: CodeTry;
  try {
    attempt = await openCodeTry(deps.codeTries, {
      marketId: context.market.marketId,
      accountId,
      origin: input.clientOrigin ?? null,
    });
  } catch {
    return err({ code: 'promotions.unavailable' });
  }
  if (attempt.kind === 'throttled') {
    return err({ code: 'request.throttled', retryAfterSeconds: attempt.retryAfterSeconds });
  }
  const answer = await addCode(deps, context, switched.value, accountId, normaliseCode(text));
  await attempt.settle(answer.ok && answer.value.refusal === 'not-usable');
  return answer;
}

async function addCode(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  accountId: Id<'Account'>,
  text: string,
): Promise<Result<SaveCodeAnswer, PromotionsFailure>> {
  const { market } = context;
  const now = deps.clock.now();
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      // As in the cart: a generated code goes before a public one with the same text, and one that
      // is tied to another account is not there at all.
      const hash = deps.codeCrypto.available ? deps.codeCrypto.hash(text) : null;
      const generated = hash === null ? null : await deps.batchCodes.find(market, hash);
      const isGenerated =
        hash !== null &&
        generated !== null &&
        (await deps.savedCodes.holdOf(market, hash, accountId)) !== 'other';
      const code = isGenerated ? { code: null, codeHash: hash } : { code: text, codeHash: null };
      const promotion = isGenerated
        ? await deps.promotions.find(market, generated.promotionId)
        : await deps.promotions.findByCode(market, text);
      const ids = promotion === null ? [] : [promotion.id];
      return ok({
        code,
        promotion: promotion !== null && CODE_TYPES.includes(promotion.type) ? promotion : null,
        own: await deps.savedCodes.findOwn(market, accountId, code),
        ownUses: isGenerated ? await deps.batchCodes.accountUses(market, hash, accountId) : 0,
        usage: await deps.promotions.usageOf(market, ids),
        customerUses: await deps.redemptions.customerUses(market, accountId, ids),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'promotions.unavailable' });
  const { code, promotion, own, ownUses, usage, customerUses } = read.value;
  if (promotion === null) return ok(refused('not-usable'));

  if (own === null) {
    const refusal = codeRefusalOf({
      record: promotion,
      forThisCustomer: await isForAccount(deps, context, promotion, accountId),
      currency: settings.currency,
      testMode: false,
      platformMoneyAllowed: taxAllowsPromotion(settings.rules, promotion),
      now,
      usage: usage.get(promotion.id),
      customerUses: customerUses.get(promotion.id) ?? 0,
      // No cart: whether the code saves anything on one is said when it is used.
      request: { lines: [], shipping: [] },
      covers: () => false,
      withoutMinimum: () => null,
    });
    if (refusal.reason !== 'no-saving') {
      return ok(refused(code.code === null ? 'not-usable' : refusal.reason));
    }
  }

  return deps.unitOfWork.run<SaveCodeAnswer, PromotionsFailure>(market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    if (own === null) {
      const saved = { ...code, id: deps.ids.next<'SavedCode'>(), savedAt: now };
      const outcome = await deps.savedCodes.save(market, {
        ...saved,
        customerAccountId: accountId,
        promotionId: promotion.id,
      });
      // An order of their own holds the last use: they know the code, so this is no guess.
      if (outcome === 'taken') {
        return ok(refused(ownUses > 0 ? 'own-limit-reached' : 'not-usable'));
      }
    }
    const row = await deps.savedCodes.findOwn(market, accountId, code);
    const coupon = row === null ? null : await shownOf(deps, context, settings, row, now);
    // In the account, but its promotion is paused, say: the owner is told that it gives nothing now.
    return ok(coupon === null ? refused('no-saving') : { coupon, refusal: null });
  });
}

const shownOf = async (
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  saved: SavedCodeRecord,
  now: Temporal.Instant,
): Promise<MyCoupon | null> =>
  (await myCouponsOf(deps, context, settings, saved.customerAccountId, [], [saved], now))[0] ??
  null;

/** Whether the code is for everybody, or for a group the account is known to be in (fail closed). */
async function isForAccount(
  deps: PromotionsDependencies,
  context: CallContext,
  promotion: PromotionRecord,
  accountId: Id<'Account'>,
): Promise<boolean> {
  if (promotion.segmentKind === null) return true;
  if (promotion.segmentKind !== 'MANUAL_GROUP' || promotion.segmentGroupId === null) return false;
  try {
    const member = await deps.groupMembership.isMember(
      context,
      promotion.segmentGroupId,
      accountId,
    );
    return member.known && member.value;
  } catch {
    return false;
  }
}
