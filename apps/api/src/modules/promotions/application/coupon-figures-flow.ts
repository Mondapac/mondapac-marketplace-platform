// Reporting's reads for the Coupons card and the coupons row of Analytics > Marketing (marketing
// plan PR 1.6): which discounts came with a code, and how the platform's coupons are doing.
import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { isPlatformAdminActor } from '../../../platform/authz';
import { heldKeys, type PermissionProbe } from '../../../platform/list-query';
import {
  COUPON_ENDS_SOON_DAYS,
  MAX_RANKED_DISCOUNTS,
  type CouponFigures,
  type DiscountCostFailure,
  type DiscountCostRequest,
  type PromotionCodeKind,
} from '../contracts/promotions-reporting.facade';
import { codeKindOf } from '../domain/discount-cost';
import { promotionStatusOf } from './coupon-list-flow';
import { isDiscountCostRequest } from './discount-cost-request';
import { activeSettings } from './market-switch';
import type { CouponFiguresReader } from './ports/coupon-figures.reader';
import type { CodePromotion, CouponListReader } from './ports/coupon-list.reader';
import type { PromotionsDependencies } from './promotions-dependencies';
import { taxAllowsType } from '../domain/promotion';

const logger = new Logger('CouponFigures');

export interface CouponFiguresDependencies extends PromotionsDependencies {
  readonly couponFigures: CouponFiguresReader;
  readonly couponList: Pick<CouponListReader, 'codePromotions'>;
  /** Whether the caller holds `promotions.promotion.view`: without it nothing about apologies. */
  readonly viewProbe: PermissionProbe;
}

export interface CodePromotionsInput {
  readonly keys: readonly string[];
}

/** A failure of the store is `promotions.unavailable`, logged by its class. */
export async function answered<T>(
  name: string,
  context: CallContext,
  read: () => Promise<Result<T, DiscountCostFailure>>,
): Promise<Result<T, DiscountCostFailure>> {
  try {
    return await read();
  } catch (error) {
    logger.warn({
      msg: `promotions.${name}.read-failed`,
      thrown:
        error instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(error.constructor.name)
          ? error.constructor.name
          : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'promotions.unavailable' });
  }
}

/** Which of the discounts are used with a code. The Market settings have a key that is no id. */
export async function codePromotions(
  deps: CouponFiguresDependencies,
  context: CallContext,
  input: CodePromotionsInput,
): Promise<Result<ReadonlyMap<string, PromotionCodeKind>, DiscountCostFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const asked: unknown = input?.keys;
  if (!Array.isArray(asked) || asked.length > MAX_RANKED_DISCOUNTS) {
    return err({ code: 'validation.failed' });
  }
  const ids = new Set<Id<'Promotion'>>();
  for (const key of asked as unknown[]) {
    const parsed = typeof key === 'string' ? parseId<'Promotion'>(key) : null;
    if (parsed !== null && parsed.ok) ids.add(parsed.value);
  }
  return answered('code-promotions', context, async () => {
    const unit = await deps.unitOfWork.run<ReadonlyMap<string, PromotionCodeKind>, never>(
      context.market,
      async () => ok(await deps.couponFigures.codeKinds(context.market, [...ids])),
      { readOnly: true },
    );
    return unit.ok ? unit : err({ code: 'promotions.unavailable' });
  });
}

const idsOf = (promotions: readonly CodePromotion[]) => promotions.map((one) => one.record.id);
const endsBefore = ({ record }: CodePromotion, at: Temporal.Instant): boolean =>
  record.endsAt !== null && record.endsAt.epochMilliseconds < at.epochMilliseconds;

/** The figures of the platform's coupons. Off, only what is ready now is left out. */
export async function couponFigures(
  deps: CouponFiguresDependencies,
  context: CallContext,
  input: DiscountCostRequest,
): Promise<Result<CouponFigures, DiscountCostFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  if (!isDiscountCostRequest(input)) return err({ code: 'validation.failed' });
  const { market } = context;
  return answered('coupon-figures', context, async () => {
    const [switched, held] = await Promise.all([
      activeSettings(deps, context),
      heldKeys(context, { view: deps.viewProbe }),
    ]);
    if (!switched.ok && switched.error.code !== 'promotions.disabled') {
      return err({ code: 'promotions.unavailable' });
    }
    // As checkout does: the platform's own money needs the Market's tax ruling.
    const on =
      switched.ok && taxAllowsType(switched.value.rules, 'BATCH_CODE') ? switched.value : null;
    const now = deps.clock.now();
    const { from } = input.window;
    // The period may reach past now: a coupon that ends later today has not ended.
    const to = endsAtLatest(input.window.to, now);
    const unit = await deps.unitOfWork.run<CouponFigures, never>(
      market,
      async () => {
        const all = await deps.couponList.codePromotions(market);
        // Coupons taken with points are a cost of the points, not of the coupons (PR 6.3).
        const generated = all.filter(
          ({ record }) =>
            !record.testMode &&
            codeKindOf(record.type, record.systemPurpose ?? null) === 'generated',
        );
        const endsLater = generated.filter((one) => !endsBefore(one, from));
        const [endedUnused, ready, apologyUses] = await Promise.all([
          from.epochMilliseconds < to.epochMilliseconds
            ? deps.couponFigures.countEndedUnused(market, {
                from,
                to,
                endsWithin: idsOf(endsLater.filter((one) => endsBefore(one, to))),
                endsLater: idsOf(endsLater),
              })
            : 0,
          on === null ? null : readyNow(deps, context, generated, on.timeZone, now),
          held.has('view') ? deps.couponFigures.apologyUses(market, input) : null,
        ]);
        return ok({ endedUnused, now: ready, apologyUses });
      },
      { readOnly: true },
    );
    return unit.ok ? unit : err({ code: 'promotions.unavailable' });
  });
}

const endsAtLatest = (end: Temporal.Instant, now: Temporal.Instant): Temporal.Instant =>
  end.epochMilliseconds <= now.epochMilliseconds ? end : now;

function readyNow(
  deps: CouponFiguresDependencies,
  context: CallContext,
  generated: readonly CodePromotion[],
  timeZone: string,
  now: Temporal.Instant,
): Promise<NonNullable<CouponFigures['now']>> {
  const active = generated.filter((one) => promotionStatusOf(one, now) === 'ACTIVE');
  const at = now.toZonedDateTimeISO(timeZone).add({ days: COUPON_ENDS_SOON_DAYS }).toInstant();
  const endsBy = {
    at,
    promotionIds: idsOf(
      active.filter(
        ({ record }) =>
          record.endsAt !== null && record.endsAt.epochMilliseconds <= at.epochMilliseconds,
      ),
    ),
  };
  return deps.couponFigures.countReady(context.market, idsOf(active), endsBy, now);
}
