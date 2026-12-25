import type { Id } from '@mondapac/shared-kernel';
import type { BusinessFileRevisionRepository } from '../../src/modules/sellers/application/ports/business-file-revision.repository';
import type { SellerAccessReader } from '../../src/modules/sellers/application/ports/seller-access-reader';
import { SellerAccountAccessRefused } from '../../src/modules/sellers/application/ports/seller-account-directory';
import type { BusinessFileRevision } from '../../src/modules/sellers/domain/business-file-revision';
import type { AccessState } from '../../src/modules/sellers/domain/seller-status';

/**
 * What the drafting contract reads (ADR-0071 decision 2), for one seller of a test. As it starts,
 * the seller is approved, so a use case the contract opens behaves as it does for everybody else.
 */
export class FakeDrafting {
  /** What `identity` says; null: it does not know the seller. */
  access: AccessState | null = 'approved';
  /** The stack's switch (`SELLER_DRAFTING_BEFORE_APPROVAL`). */
  on = true;
  /** The revision sent last, or null when the seller never submitted. */
  latest: Pick<BusinessFileRevision, 'kind' | 'status' | 'operatingTimezone'> | null = null;
  /** The zone of the approved revision, or null while the file has none. */
  approvedZone: string | null = null;
  /** `down`: the read fails; `refused`: `identity` refuses the actor. */
  fault: 'down' | 'refused' | null = null;
  revisionsDown = false;

  readonly ports = {
    accessReader: {
      accessOf: () => {
        if (this.fault === 'down') return Promise.reject(new Error('identity down'));
        if (this.fault === 'refused') {
          return Promise.reject(new SellerAccountAccessRefused('refused'));
        }
        return Promise.resolve(this.access);
      },
    } as unknown as SellerAccessReader,
    draftingSwitch: Object.defineProperty({ on: true }, 'on', { get: () => this.on }),
    revisions: {
      findApproved: () =>
        this.revisionsDown
          ? Promise.reject(new Error('revisions down'))
          : Promise.resolve(this.approvedZone === null ? null : {}),
      findLatest: () => Promise.resolve(this.latest),
      approvedZones: (_market: unknown, sellerIds: readonly Id<'Seller'>[]) =>
        Promise.resolve(
          new Map(
            this.approvedZone === null
              ? []
              : sellerIds.map((id) => [id, { operatingTimezone: this.approvedZone! }] as const),
          ),
        ),
    } as unknown as BusinessFileRevisionRepository,
  };
}
