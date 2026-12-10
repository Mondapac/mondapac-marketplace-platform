import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_OWN_PRODUCT_VIEW } from '../../contracts/permissions';
import type { MarketDayCalendar } from '../ports/description-writer';
import type { PhotoStudioEntitlements } from '../ports/photo-studio-entitlements';
import type { PhotoStudioRepository } from '../ports/photo-studio.repository';
import { sellerOf } from '../own-reads/own-reads.shared';

/** The seller's background removal this month, as the seller panel's Photos section shows it. */
export interface OwnPhotoStudioQuota {
  /**
   * Whether background removal can run in the Market now (studio and cutout engine on). False: the
   * panel shows no counter and no Remove background.
   */
  readonly available: boolean;
  /** The seller's mode (`off` when the membership cannot be read: fail closed). */
  readonly cutoutMode: 'automatic' | 'manual' | 'off';
  readonly cutoutsPerMonth: number;
  /** Photos counted this Market calendar month (a photo counts when its cutout starts, once). */
  readonly used: number;
  /** The first day of the next Market calendar month, `YYYY-MM-DD`: the count starts again. */
  readonly resetsOn: string;
}

export type OwnPhotoStudioQuotaFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface OwnPhotoStudioQuotaDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly photoStudio: PhotoStudioRepository;
  readonly photoStudioEntitlements: PhotoStudioEntitlements;
  readonly calendar: MarketDayCalendar;
  readonly clock: Clock;
}

/** The first day of the Market calendar month of `now`. */
export function marketMonthOf(
  calendar: MarketDayCalendar,
  context: CallContext,
  now: Temporal.Instant,
): Temporal.PlainDate {
  return Temporal.PlainDate.from(calendar.dayOf(context.market, now)).with({ day: 1 });
}

/**
 * `own-photo-studio.quota` (photo studio phase 2d): the calling seller's background removal this
 * month: its mode and monthly limit (membership `catalog.photo-studio`: override, else plan), the
 * photos counted this Market calendar month and the day the count starts again. Read only; the
 * seller is the caller's own, never an input. Rule: key `catalog.own-product.view`, the seller
 * population (also while not approved).
 */
export class OwnPhotoStudioQuotaRead extends UseCase<
  Record<string, never>,
  OwnPhotoStudioQuota,
  OwnPhotoStudioQuotaFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-photo-studio-quota',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_VIEW.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnPhotoStudioQuotaDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<OwnPhotoStudioQuota, OwnPhotoStudioQuotaFailure>> {
    const sellerId = sellerOf(context);
    if (sellerId === null) return err({ code: 'access.denied' });
    const { deps } = this;
    const { market } = context;
    // Asked outside the unit: memberships reads in a unit of its own.
    const grant = await deps.photoStudioEntitlements.ofOwnSeller(context);
    const month = marketMonthOf(deps.calendar, context, deps.clock.now());
    const read = await deps.unitOfWork
      .run(
        market,
        async () => {
          const settings = await deps.photoStudio.currentSettings(market);
          const used = await deps.photoStudio.sellerCutoutsInMonth(market, sellerId, month);
          return ok({
            available: settings !== null && settings.enabled && settings.cutoutMode !== 'off',
            used,
          });
        },
        { readOnly: true },
      )
      .catch(() => ({ ok: false as const }));
    if (!read.ok) return err({ code: 'access.unavailable' });
    return ok({
      available: read.value.available,
      cutoutMode: grant?.cutoutMode ?? 'off',
      cutoutsPerMonth: grant?.cutoutsPerMonth ?? 0,
      used: read.value.used,
      resetsOn: month.add({ months: 1 }).toString(),
    });
  }
}
