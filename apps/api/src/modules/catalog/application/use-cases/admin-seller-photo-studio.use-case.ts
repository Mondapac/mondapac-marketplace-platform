import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PRODUCT_VIEW } from '../../contracts/permissions';
import type { MarketDayCalendar } from '../ports/description-writer';
import { monthOfDay, type PhotoStudioRepository } from '../ports/photo-studio.repository';
import type {
  SellerPhotoStudioCounts,
  SellerPhotoStudioReader,
} from '../ports/seller-photo-studio.reader';

/** One seller's photo studio numbers, as the admin seller page's Photo studio card shows them. */
export interface AdminSellerPhotoStudio {
  /** The Market's studio switch (Settings › Photo studio). */
  readonly studioEnabled: boolean;
  /** The Market's cutout switch: background removal can run now (studio on, engine not off). */
  readonly cutoutAvailable: boolean;
  /** Photos counted against the seller's quota this Market calendar month (once each). */
  readonly used: number;
  /** The first day of the next Market calendar month, `YYYY-MM-DD`: the count starts again. */
  readonly resetsOn: string;
  readonly photos: SellerPhotoStudioCounts;
}

export type AdminSellerPhotoStudioFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface AdminSellerPhotoStudioDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly photoStudio: PhotoStudioRepository;
  readonly sellerPhotoStudio: SellerPhotoStudioReader;
  readonly calendar: MarketDayCalendar;
  readonly clock: Clock;
}

/**
 * `catalog.admin-seller-photo-studio` (photo studio 3i): what the studio did for one seller: the
 * Market's two switches, the photos counted against the seller's monthly quota and what became of
 * the seller's photos (Studio, Original, Processing, Failed, Waiting). Read only. The seller's
 * mode and limit are memberships' answer (the plan or an override), read from there by the page;
 * this read adds nothing of memberships. Rule: the key `catalog.product.view`, admin population
 * only. A seller id of no seller answers zeros (no existence probe).
 */
export class AdminSellerPhotoStudioRead extends UseCase<
  { readonly sellerId?: unknown },
  AdminSellerPhotoStudio,
  AdminSellerPhotoStudioFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.admin-seller-photo-studio',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminSellerPhotoStudioDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly sellerId?: unknown },
  ): Promise<Result<AdminSellerPhotoStudio, AdminSellerPhotoStudioFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const parsed = typeof input?.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    if (parsed === null || !parsed.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'sellerId', code: 'format' }] });
    }
    const sellerId = parsed.value;
    const { deps } = this;
    const month = monthOfDay(deps.calendar.dayOf(market, deps.clock.now()));
    const read = await deps.unitOfWork
      .run(
        market,
        async () => {
          const settings = await deps.photoStudio.currentSettings(market);
          const used = await deps.photoStudio.sellerCutoutsInMonth(market, sellerId, month);
          const photos = await deps.sellerPhotoStudio.counts(market, sellerId);
          return ok({ settings, used, photos });
        },
        { readOnly: true },
      )
      .catch(() => ({ ok: false as const }));
    if (!read.ok) return err({ code: 'access.unavailable' });
    const { settings } = read.value;
    const studioEnabled = settings !== null && settings.enabled;
    return ok({
      studioEnabled,
      cutoutAvailable: studioEnabled && settings.cutoutMode !== 'off',
      used: read.value.used,
      resetsOn: month.add({ months: 1 }).toString(),
      photos: read.value.photos,
    });
  }
}
