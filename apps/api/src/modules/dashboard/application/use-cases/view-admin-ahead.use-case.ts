import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import {
  orderInstantOf,
  type ComingUp,
  type ComingUpQuery,
} from '../../../../platform/work-queue/coming-up';
import {
  CERTIFICATION_SELLER_CERTIFICATE_VIEW,
  type CertificationWorkQueueFacade,
} from '../../../certification';
import {
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
  type CommissionPayoutsWorkQueueFacade,
  type MoneyToSellers,
} from '../../../commission-payouts';
import {
  CAMPAIGN_AHEAD_KINDS,
  MARKETING_CAMPAIGN_VIEW,
  type MarketingReportFacade,
} from '../../../marketing';
import {
  PROMOTION_AHEAD_KINDS,
  PROMOTIONS_PROMOTION_VIEW,
  type PromotionsReportingFacade,
} from '../../../promotions';
import { sectionWithSignal, type KpiSection } from '../kpi-section';
import type { ViewerPermissions } from '../ports/viewer-permissions';

/** "Next 7 days": this many Market days, today included. */
export const AHEAD_DAYS = 7;
/** The most rows of the list; the rest are only counted. */
export const AHEAD_ROWS = 7;

export const AHEAD_KINDS = [
  ...CAMPAIGN_AHEAD_KINDS,
  ...PROMOTION_AHEAD_KINDS,
  'certificates-end',
] as const;
export type AheadKind = (typeof AHEAD_KINDS)[number];

/** One row: a named thing with the id its link opens, or the certificates of a day with a count. */
export interface AheadItem {
  readonly kind: AheadKind;
  readonly at: Temporal.Instant;
  /** The Market day it stands under; something that ends at midnight stands under the day before. */
  readonly day: Temporal.PlainDate;
  readonly name: string | null;
  readonly targetId: string | null;
  readonly count: number | null;
}

export interface NextDays {
  readonly from: Temporal.PlainDate;
  /** The last day, included. */
  readonly to: Temporal.PlainDate;
  readonly items: readonly AheadItem[];
  /** How many more there are after `items`. */
  readonly more: number;
  /** Whether an owner failed or was late: what it knows is missing from `items` and `more`. */
  readonly incomplete: boolean;
}

/** A section is null when the admin holds no key for it, and `error` when it cannot be read. */
export interface AdminAhead {
  readonly generatedAt: Temporal.Instant;
  readonly moneyToSellers: KpiSection<MoneyToSellers> | null;
  readonly nextDays: KpiSection<NextDays> | null;
}

export interface AdminAheadDependencies {
  readonly viewer: ViewerPermissions;
  readonly payouts: Pick<CommissionPayoutsWorkQueueFacade, 'moneyToSellers'>;
  readonly marketing: Pick<MarketingReportFacade, 'campaignsAhead'>;
  readonly promotions: Pick<PromotionsReportingFacade, 'promotionsAhead'>;
  readonly certification: Pick<CertificationWorkQueueFacade, 'certificatesEnding'>;
  readonly clock: Clock;
  /** The Market's IANA zone (Market configuration): the days are the Market's. */
  readonly zoneOf: (market: MarketContext) => string;
  /** How long one owner may take. */
  readonly timeoutMs: number;
}

/** A row before its day is worked out. */
type AheadEntry = Omit<AheadItem, 'day'> & { readonly ends: boolean };

/**
 * `GET dashboard/admin/ahead` (dashboard plan PR 3): the money going to sellers and what starts,
 * goes out or ends in the next {@link AHEAD_DAYS} Market days. It has no period of its own to
 * choose. Rule `own-resources`, like the work queue: each owner is asked only behind its key and
 * checks it again. Only a platform admin acting as themselves. Nothing is cached: the page asks
 * once when it opens, and every read is a few indexed rows or one sum.
 */
export class ViewAdminAhead extends UseCase<Record<string, never>, AdminAhead, AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'dashboard.view-admin-ahead',
    rule: { kind: 'own-resources' },
    // Not a seller route: the population check below refuses a seller in any state.
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminAheadDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<AdminAhead, AccessDenied>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const viewer = await this.deps.viewer.describe(context);
    if (!viewer.ok) return err(viewer.error);
    if (viewer.value.population !== 'admin') return err({ code: 'access.denied' });
    const held = new Set(viewer.value.permissionKeys);
    const now = this.deps.clock.now();
    const [moneyToSellers, nextDays] = await Promise.all([
      held.has(COMMISSION_PAYOUTS_PAYOUT_VIEW.key)
        ? sectionWithSignal('money-to-sellers', this.deps.timeoutMs, (signal) =>
            this.deps.payouts.moneyToSellers(context, { now, signal }),
          )
        : null,
      this.nextDays(context, held, now),
    ]);
    return ok({ generatedAt: now, moneyToSellers, nextDays });
  }

  private async nextDays(
    context: CallContext,
    held: ReadonlySet<string>,
    now: Temporal.Instant,
  ): Promise<KpiSection<NextDays> | null> {
    const zone = this.deps.zoneOf(context.market);
    const from = now.toZonedDateTimeISO(zone).toPlainDate();
    const until = from.add({ days: AHEAD_DAYS }).toZonedDateTime(zone).toInstant();
    const query = { now, until, limit: AHEAD_ROWS };
    const answers = await Promise.all(
      this.sources(context)
        .filter((source) => held.has(source.requires))
        .map((source) =>
          sectionWithSignal(`next-days.${source.owner}`, this.deps.timeoutMs, (signal) =>
            source.read({ ...query, signal }),
          ),
        ),
    );
    // A null answer is a key the owner refused after all: the same as not holding it.
    const asked = answers.filter((answer) => answer !== null);
    if (asked.length === 0) return null;
    const read = asked.flatMap((answer) => (answer.status === 'ok' ? [answer.value] : []));
    if (read.length === 0) return { status: 'error' };
    const items = read
      .flatMap((answer) => answer.items)
      .sort((a, b) => Temporal.Instant.compare(orderInstantOf(a), orderInstantOf(b)))
      .slice(0, AHEAD_ROWS)
      .map(({ ends, ...item }) => ({
        ...item,
        day: orderInstantOf({ at: item.at, ends }).toZonedDateTimeISO(zone).toPlainDate(),
      }));
    return {
      status: 'ok',
      value: {
        from,
        to: from.add({ days: AHEAD_DAYS - 1 }),
        items,
        more: read.reduce((sum, answer) => sum + answer.total, 0) - items.length,
        incomplete: read.length < asked.length,
      },
    };
  }

  /** The three owners, each behind its own key. */
  private sources(context: CallContext): readonly {
    readonly owner: string;
    readonly requires: string;
    readonly read: (query: ComingUpQuery) => Promise<Result<ComingUp<AheadEntry>, AccessDenied>>;
  }[] {
    const { marketing, promotions, certification } = this.deps;
    return [
      {
        owner: 'marketing',
        requires: MARKETING_CAMPAIGN_VIEW.key,
        read: async (query) =>
          entries(await marketing.campaignsAhead(context, query), (item) => ({
            kind: item.kind,
            ends: item.ends,
            at: item.at,
            name: item.name,
            targetId: item.campaignId,
            count: null,
          })),
      },
      {
        owner: 'promotions',
        requires: PROMOTIONS_PROMOTION_VIEW.key,
        read: async (query) =>
          entries(await promotions.promotionsAhead(context, query), (item) => ({
            kind: item.kind,
            ends: item.ends,
            at: item.at,
            name: item.name,
            targetId: item.promotionId,
            count: null,
          })),
      },
      {
        owner: 'certification',
        requires: CERTIFICATION_SELLER_CERTIFICATE_VIEW.key,
        read: async (query) =>
          entries(await certification.certificatesEnding(context, query), (item) => ({
            kind: 'certificates-end',
            ends: true,
            at: item.at,
            name: null,
            targetId: null,
            count: item.count,
          })),
      },
    ];
  }
}

function entries<Item>(
  answer: Result<ComingUp<Item>, AccessDenied>,
  toEntry: (item: Item) => AheadEntry,
): Result<ComingUp<AheadEntry>, AccessDenied> {
  return answer.ok
    ? ok({ items: answer.value.items.map(toEntry), total: answer.value.total })
    : answer;
}
