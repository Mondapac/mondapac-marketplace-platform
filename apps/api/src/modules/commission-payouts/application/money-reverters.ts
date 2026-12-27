import { parseId, type CallContext, type Id } from '@mondapac/shared-kernel';
import {
  impactItem,
  type ChangeImpact,
  type RevertOutcome,
  type RevertRequest,
  type SystemChangeReverter,
} from '../../system-requests';
import { CommissionRateReverted, SellerSettingReverted } from '../domain/audit';
import { isRateBps } from '../domain/commission';
import {
  chainAt,
  earliestDay,
  hasStarted,
  noticeHoursOf,
  startAtOnce,
} from '../domain/market-commission-change';
import {
  effectiveSteps,
  inRange,
  payoutRangeOf,
  sellerChangeDirection,
} from '../domain/payout-settings';
import type { SellerNames } from './ports/seller-names';
import { valueAt } from '../domain/market-commission';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
import { movesPayoutSlots } from './market-commission-flow';
import { readReviewedSetting } from './money-review';
import { sellerIdOf } from './rate-flow';
import { isActingAs } from './step-up';
import { announceSellerSetting, storeSellerChange } from './seller-setting-flow';
import { ScheduleSellerSetting } from './use-cases/schedule-seller-setting.use-case';

// The reverters of area money (see money-review.ts): each restores the value before a rejected or
// withdrawn change, only while the subject still holds the value after.

const adminOf = (context: CallContext): Id<'Account'> => {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin' || isActingAs(context)) {
    throw new Error('commission-payouts: a revert needs a signed-in admin acting as themselves');
  }
  return actor.accountId;
};

/**
 * The queue's labels of sellers (the subject of both money kinds): each seller's public store
 * name, read through sellers' facade (`SellerNames`). An unknown seller, a nameless one and a
 * failed read give no label.
 */
async function storeLabels(
  names: SellerNames | null,
  context: CallContext,
  subjectRefs: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const labels = new Map<string, string>();
  if (names === null) return labels;
  const ids = [...new Set(subjectRefs.map(sellerIdOf).filter((id) => id !== null))];
  if (ids.length === 0) return labels;
  const found = await names.storeNames(context, ids);
  if (found === 'unavailable') return labels;
  for (const ref of subjectRefs) {
    const sellerId = sellerIdOf(ref);
    const name = sellerId === null ? null : found.get(sellerId);
    if (typeof name === 'string' && name.trim() !== '') labels.set(ref, name);
  }
  return labels;
}

/**
 * The impact of a seller's own rate or payout terms (the request's detail page): that one seller.
 * No read: the subject is the seller, so the count is known; a ref that is not a seller id gives
 * none.
 */
export function oneSellerImpact(subjectRef: string): Promise<ChangeImpact | null> {
  return Promise.resolve(
    sellerIdOf(subjectRef) === null ? null : { items: [impactItem('sellers', 1)] },
  );
}

/** A stored rate value: null (the Market rate) or a rate an admin could set today. */
const rateOf = (value: unknown): number | null | undefined =>
  value === null || isRateBps(value) ? value : undefined;

/**
 * Restores a seller's own rate (or removes it when there was none before), in the open unit of
 * the decision, audited as a revert of the request. Applies to orders placed after it. (When the
 * seller had no row, nothing is locked: the same race two admins' first sets already have.)
 */
export class CommissionRateReverter implements SystemChangeReverter {
  constructor(
    private readonly deps: CommissionPayoutsDependencies,
    private readonly names: SellerNames | null = null,
  ) {}

  /** The seller's store name. */
  describe(context: CallContext, subjectRefs: readonly string[]) {
    return storeLabels(this.names, context, subjectRefs);
  }

  /** One seller: a seller's own rate or terms touch only that seller. */
  impact(_context: CallContext, request: RevertRequest): Promise<ChangeImpact | null> {
    return oneSellerImpact(request.subjectRef);
  }

  async revert(context: CallContext, request: RevertRequest): Promise<RevertOutcome> {
    const admin = adminOf(context);
    const sellerId = sellerIdOf(request.subjectRef);
    const restore = rateOf(request.before.rateBps);
    const expected = rateOf(request.after.rateBps);
    if (sellerId === null || restore === undefined || expected === undefined) return 'gone';
    const commission = await this.deps.marketCommission.read(context.market);
    if (commission === null) {
      throw new Error('commission-payouts: the Market has no commission rate');
    }
    const marketRateBps = valueAt(commission.generalRate, this.deps.clock.now());
    const current = await this.deps.rates.findForUpdate(context.market, sellerId);
    if ((current?.rateBps ?? null) !== expected) return 'changed-since';
    if (restore === null) {
      if (current === null || !(await this.deps.rates.remove(context.market, sellerId))) {
        return 'changed-since';
      }
    } else {
      await this.deps.rates.save(context.market, {
        sellerId,
        rateBps: restore,
        updatedAt: this.deps.clock.now(),
        updatedBy: admin,
      });
    }
    await this.deps.audit.record(
      context,
      CommissionRateReverted.entry(sellerId, {
        before: { rateBps: current?.rateBps ?? null },
        after: {
          rateBps: restore,
          marketRateBps,
          requestId: request.requestId,
        },
      }),
    );
    return 'reverted';
  }
}

const splitSubject = (subjectRef: string) => subjectRef.split(':')[0] ?? '';

/**
 * Takes one seller's payout term back (ADR-0077), in the open unit of the decision. Before its start the
 * change is cancelled (`starting` in the last two minutes, when the table lets nobody). After it the value before is scheduled again with the wait any such change has: 30
 * days when that is worse for the seller, 72 hours when it is better, else at once; a rejection is no way
 * round what sellers are promised. A request opened before the terms had dates is gone.
 */
export class PayoutTermsReverter implements SystemChangeReverter {
  constructor(
    private readonly deps: CommissionPayoutsDependencies,
    private readonly names: SellerNames | null = null,
  ) {}

  /** The seller's store name. */
  async describe(context: CallContext, subjectRefs: readonly string[]) {
    const labels = await storeLabels(this.names, context, subjectRefs.map(splitSubject));
    return new Map(
      subjectRefs.flatMap((ref) => {
        const label = labels.get(splitSubject(ref));
        return label === undefined ? [] : [[ref, label] as const];
      }),
    );
  }

  /** One seller: a seller's own rate or terms touch only that seller. */
  impact(_context: CallContext, request: RevertRequest): Promise<ChangeImpact | null> {
    return oneSellerImpact(splitSubject(request.subjectRef));
  }

  /**
   * Whoever scheduled the value does not decide on it, also when another admin's cancel opened the request:
   * the value that stays is then still their own. The same holds for the value a reject of such a request
   * would bring back, which may be one that a reviewer took from them.
   */
  async isInterested(context: CallContext, request: RevertRequest): Promise<boolean> {
    const id = parseId(readReviewedSetting(request.after)?.versionId ?? '');
    if (!id.ok) return false;
    const by = adminOf(context);
    const find = (version: Id<'SellerSettingVersion'>) =>
      this.deps.sellerSettings.find(context.market, version);
    const version = await find(id.value as Id<'SellerSettingVersion'>);
    if (version === null) return false;
    if (version.scheduledBy === by) return true;
    if (request.kept !== true || version.supersedesId === null) return false;
    return (await find(version.supersedesId))?.scheduledBy === by;
  }

  /** Before the unit: whoever takes a term back must be allowed to change one. Fails closed. */
  async check(context: CallContext): Promise<'ok' | 'not-permitted'> {
    try {
      const { allowed } = await this.deps.authorisation.check(
        context,
        ScheduleSellerSetting.access,
      );
      return allowed ? 'ok' : 'not-permitted';
    } catch {
      return 'not-permitted';
    }
  }

  async revert(context: CallContext, request: RevertRequest): Promise<RevertOutcome> {
    const by = adminOf(context);
    const { deps } = this;
    const { market } = context;
    const before = readReviewedSetting(request.before);
    const after = readReviewedSetting(request.after);
    const id = after === null || after.versionId === null ? null : parseId(after.versionId);
    if (before === null || after === null || id === null || !id.ok) return 'gone';
    const { setting } = after;
    const version = await deps.sellerSettings.find(market, id.value as Id<'SellerSettingVersion'>);
    if (version === null || request.subjectRef !== `${version.sellerId}:${setting}`) return 'gone';
    const { sellerId, startsAt } = version;
    if (startsAt === null || version.cancelled !== null) return 'changed-since';

    const now = deps.clock.now();
    const reason = `Taken back in System requests (${request.requestId})`;
    const audited = { sellerId, setting, requestId: request.requestId };
    const live = (await deps.sellerSettings.live(market, sellerId)).filter(
      (other) => other.setting === setting,
    );
    const { current, next } = chainAt(live, now);
    if (next?.id === version.id) {
      // The table stops a cancellation this near to the start, and nothing may follow a waiting change.
      if (hasStarted(startsAt, now)) return 'starting';
      if (!(await deps.sellerSettings.cancel(market, version.id, { at: now, by, reason }))) {
        return 'changed-since';
      }
      await deps.audit.record(
        context,
        SellerSettingReverted.entry(version.id, {
          before: { number: version.number },
          after: { ...audited, number: current?.number ?? null, cancelled: true, startsAt },
        }),
      );
      await announceSellerSetting(deps, context, version, 'cancelled', now);
      return 'reverted';
    }

    const settings = deps.policy.settings(market);
    const numbers = await deps.terms.marketNumbers(market);
    if (settings === null || numbers === null) {
      throw new Error('commission-payouts: the Market has no usable payout terms');
    }
    // By value too: a change after this one was taken back, and the version that did it holds this number.
    const held =
      current !== null && (current.id === version.id || current.number === version.number);
    if (!held || next !== null) return 'changed-since';
    const range = payoutRangeOf(setting, numbers.config.minimumMinorCap);
    if (before.number !== null && !inRange(before.number, range)) return 'gone';
    // Judged with and without every waiting change of the Market, as strictly as the worst of them.
    const steps = effectiveSteps({
      ...{ before: version.number, after: before.number, startsAt: now },
      general: numbers.general[setting],
    });
    const noticeHours = noticeHoursOf(sellerChangeDirection(setting, steps));
    const restoresAt =
      noticeHours === 0
        ? startAtOnce(now)
        : earliestDay(noticeHours, now, settings.timeZone)
            .toZonedDateTime(settings.timeZone)
            .toInstant();
    const restored = await storeSellerChange(
      deps,
      context,
      {
        ...{ sellerId, setting, after: before.number, noticeHours },
        ...{ startsAt: restoresAt, current },
      },
      { by, reason, now },
    );
    await deps.audit.record(
      context,
      SellerSettingReverted.entry(restored.id, {
        before: { number: version.number },
        after: { ...audited, number: before.number, cancelled: false, startsAt: restoresAt },
      }),
    );
    await announceSellerSetting(deps, context, restored, 'scheduled', now);
    if (movesPayoutSlots(setting)) {
      await deps.cursors.lookAgainAt(market, sellerId, restoresAt, now);
    }
    return 'reverted';
  }
}
