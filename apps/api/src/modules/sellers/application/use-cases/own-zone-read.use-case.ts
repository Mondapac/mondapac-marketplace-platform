import { err, isActingAsSeller, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { logDraftOutcome, sellerActorOf } from '../draft/draft-support';
import { storeSettingsLogger } from '../store-settings/store-settings';
import type { AdminStoreNamesReader } from '../ports/admin-store-names.reader';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';

export interface OwnZoneView {
  /** The IANA zone the seller chose, from the approved revision. */
  readonly zone: string;
  /** The store's name, for the banner of an admin inside the panel only (SEL-08, ADR-0088). */
  readonly storeName?: string;
}

export type OwnZoneFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'file.not-found' }
  | { readonly code: 'sellers.unavailable' };

export interface OwnZoneReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly revisions: BusinessFileRevisionRepository;
  readonly adminStoreNames: AdminStoreNamesReader;
}

/**
 * `sellers.own-zone-read`: the operating time zone of the acting seller's approved revision, for
 * the seller panel to read and write times in the seller's own zone (special-price windows). Rule
 * `own-resources`, approved sellers only; the seller is the actor's, no route takes a seller id.
 * Only the zone is answered, never a draft value or any personal data; an admin inside the panel
 * (SEL-08) also gets the store's name, which every buyer sees. One read-only unit.
 */
export class OwnZoneRead extends UseCase<Record<string, never>, OwnZoneView, OwnZoneFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.own-zone-read',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnZoneReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<OwnZoneView, OwnZoneFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    try {
      const read = await this.deps.unitOfWork.run<OwnZoneView, OwnZoneFailure>(
        context.market,
        async () => {
          const zones = await this.deps.revisions.approvedZones(context.market, [owner.sellerId]);
          const found = zones.get(owner.sellerId);
          if (found === undefined) return err({ code: 'file.not-found' });
          const zone = found.operatingTimezone;
          if (!isActingAsSeller(context.actor)) return ok({ zone });
          const names = await this.deps.adminStoreNames.storeNames(context.market, [
            owner.sellerId,
          ]);
          const storeName = names.get(owner.sellerId)?.approved;
          return ok({ zone, ...(storeName == null ? {} : { storeName }) });
        },
        { readOnly: true },
      );
      logDraftOutcome('own-zone-read', context, owner.sellerId, read.ok ? 'read' : read.error.code);
      return read;
    } catch (error) {
      storeSettingsLogger.error({
        msg: 'sellers.own-zone-read.failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'sellers.unavailable' });
    }
  }
}
