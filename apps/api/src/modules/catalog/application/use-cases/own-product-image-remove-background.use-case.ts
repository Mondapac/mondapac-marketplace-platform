import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import { ownedProduct } from '../images/own-product-access';
import type { MarketDayCalendar } from '../ports/description-writer';
import type { PhotoStudioEntitlements } from '../ports/photo-studio-entitlements';
import {
  CUTOUT_CAP_WINDOW_MS,
  CUTOUT_REQUESTS_PER_SELLER_DAY,
  monthOfDay,
  STUDIO_ENGINE_VERSION,
  type PhotoStudioRepository,
} from '../ports/photo-studio.repository';
import type { ProductImageRepository } from '../ports/product-image.repository';
import type { ProductRepository } from '../ports/product.repository';
import { invalid, sellerOf, type ValidationFailure } from '../own-reads/own-reads.shared';

export interface OwnProductImageRemoveBackgroundInput {
  readonly productId: string;
  readonly imageId: string;
}

/**
 * Why a Remove background is refused:
 * - `cutout.unavailable`: the Market's studio or cutout engine is off, or the membership cannot be
 *   read (fail closed);
 * - `cutout.plan-off`: the seller's plan has no background removal;
 * - `cutout.already-removed`: the photo's studio version has its background removed;
 * - `cutout.in-progress`: a job of the photo waits or runs;
 * - `cutout.monthly-limit`: this month's photos are used (a photo counted before is not refused);
 * - `cutout.daily-cap`: the Market's daily cutout cap is reached; try again later;
 * - `cutout.retry-later`: the seller asked half the Market's daily cap (at most
 *   {@link CUTOUT_REQUESTS_PER_SELLER_DAY}) times in 24 hours,
 *   or asked again within 24 hours for a photo already counted (its cutout ran, and failed or was
 *   skipped): a counted photo runs without counting, so it is limited to one try a day.
 */
export type RemoveBackgroundRefusal =
  | 'cutout.unavailable'
  | 'cutout.plan-off'
  | 'cutout.already-removed'
  | 'cutout.in-progress'
  | 'cutout.monthly-limit'
  | 'cutout.daily-cap'
  | 'cutout.retry-later';

export type OwnProductImageRemoveBackgroundFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'image.not-found' }
  | { readonly code: RemoveBackgroundRefusal }
  | ValidationFailure;

export interface OwnProductImageRemoveBackgroundDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly products: ProductRepository;
  readonly images: ProductImageRepository;
  readonly photoStudio: PhotoStudioRepository;
  readonly photoStudioEntitlements: PhotoStudioEntitlements;
  readonly calendar: MarketDayCalendar;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * `own-product.remove-background` (photo studio phase 2d, design section 15): the seller asks for
 * the background removal of one of their own photos (Remove background; a plan in `manual` mode,
 * or a photo that got none, for example while the Market's daily cap was reached). It queues a new
 * studio job of the photo, at the current settings, that names the account that asked; the photo
 * worker then runs the cutout under the usual gates (Market switch, daily cap, load, monthly
 * quota) and counts the photo when the cutout starts (once ever; a photo counted before runs again
 * without counting). The quota is checked here first so the seller gets a plain answer; the worker
 * checks it again. Nothing about the photo's review changes: the studio version comes from the same
 * reviewed upload. Another seller's product, an unknown or taken-down photo, and a photo with no
 * private master answer one `image.not-found`. The job row records who asked and when (no audit:
 * the seller's own photo, within its plan). Rule: key `catalog.own-product.edit`, the seller
 * population (approved sellers only).
 */
export class OwnProductImageRemoveBackground extends UseCase<
  OwnProductImageRemoveBackgroundInput,
  { readonly background: 'requested' },
  OwnProductImageRemoveBackgroundFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-product-image-remove-background',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_EDIT.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnProductImageRemoveBackgroundDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OwnProductImageRemoveBackgroundInput,
  ): Promise<Result<{ readonly background: 'requested' }, OwnProductImageRemoveBackgroundFailure>> {
    const sellerId = sellerOf(context);
    if (sellerId === null || context.actor.kind !== 'authenticated') {
      return err({ code: 'access.denied' });
    }
    const { accountId } = context.actor;
    if (typeof input !== 'object' || input === null) return invalid('body', 'type');
    const product =
      typeof input.productId === 'string' ? parseId<'Product'>(input.productId) : null;
    if (product === null || !product.ok) return invalid('productId', 'format');
    const image = typeof input.imageId === 'string' ? parseId<'ProductImage'>(input.imageId) : null;
    if (image === null || !image.ok) return invalid('imageId', 'format');
    const { market } = context;
    const { deps } = this;

    // Asked outside the unit: memberships reads in a unit of its own.
    const grant = await deps.photoStudioEntitlements.ofOwnSeller(context);
    if (grant === null) return err({ code: 'cutout.unavailable' });
    if (grant.cutoutMode === 'off') return err({ code: 'cutout.plan-off' });

    type Refused = { readonly code: 'image.not-found' | RemoveBackgroundRefusal };
    const outcome = await deps.unitOfWork
      .run<true, Refused>(market, async () => {
        const owned = await ownedProduct(deps.products, market, sellerId, product.value);
        if (owned === null) return err({ code: 'image.not-found' as const });
        const photo = await deps.images.find(market, product.value, image.value);
        if (photo === null || photo.state !== 'clean' || !photo.masterObjectKey) {
          return err({ code: 'image.not-found' as const });
        }
        const settings = await deps.photoStudio.currentSettings(market);
        if (settings === null || !settings.enabled || settings.cutoutMode === 'off') {
          return err({ code: 'cutout.unavailable' as const });
        }
        const studio = photo.studio;
        if (studio?.jobStatus === 'queued' || studio?.jobStatus === 'running') {
          return err({ code: 'cutout.in-progress' as const });
        }
        if (studio?.backgroundRemoved === true && studio.files.length > 0) {
          return err({ code: 'cutout.already-removed' as const });
        }
        const now = deps.clock.now();
        const dayAgo = now.subtract({ milliseconds: CUTOUT_CAP_WINDOW_MS });
        if (await deps.photoStudio.cutoutCounted(market, image.value)) {
          // Counted before: it runs again without counting, so at most one try a day.
          const tries = await deps.photoStudio.cutoutRequestsSince(
            market,
            { imageId: image.value },
            dayAgo,
          );
          if (tries > 0) return err({ code: 'cutout.retry-later' as const });
        } else {
          const month = monthOfDay(deps.calendar.dayOf(market, now));
          const used = await deps.photoStudio.sellerCutoutsInMonth(market, sellerId, month);
          if (used >= grant.cutoutsPerMonth) return err({ code: 'cutout.monthly-limit' as const });
        }
        const runs = await deps.photoStudio.cutoutRunsSince(market, dayAgo);
        if (runs >= settings.cutoutDailyCap) return err({ code: 'cutout.daily-cap' as const });
        // One seller never asks for more than half of the Market's daily cap (at most 100).
        const sellerLimit = Math.min(
          CUTOUT_REQUESTS_PER_SELLER_DAY,
          Math.max(1, Math.floor(settings.cutoutDailyCap / 2)),
        );
        const asked = await deps.photoStudio.cutoutRequestsSince(market, { sellerId }, dayAgo);
        if (asked >= sellerLimit) {
          return err({ code: 'cutout.retry-later' as const });
        }
        const added = await deps.photoStudio.enqueue(market, {
          id: deps.ids.next<'PhotoStudioJob'>(),
          imageId: image.value,
          productId: product.value,
          settingsVersion: settings.version,
          engineVersion: STUDIO_ENGINE_VERSION,
          priority: 0,
          createdAt: now,
          cutoutRequestedBy: accountId,
        });
        // Another request of the photo was queued at the same moment.
        return added ? ok(true as const) : err({ code: 'cutout.in-progress' as const });
      })
      .catch(() => ({ ok: false as const, error: { code: 'access.unavailable' as const } }));
    if (!outcome.ok) return err(outcome.error);
    return ok({ background: 'requested' });
  }
}
