import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SellerPurgeMark } from '../../../sellers';
import type { DocumentVault } from '../ports/document-ports';
import type {
  PurgedCertificates,
  SellerDraftCertificates,
} from '../ports/seller-draft-certificates';

export interface PurgeSellerCertificatesInput {
  readonly sellerId: Id<'Seller'>;
  /** The event the purge comes from, for tracing. */
  readonly causeEventId: string;
}

export interface PurgeSellerCertificatesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly draftCertificates: SellerDraftCertificates;
  readonly purgeMark: SellerPurgeMark;
  readonly vault: DocumentVault;
  readonly clock: Clock;
}

export type PurgeSellerCertificatesOutput =
  | { readonly code: 'purged'; readonly certificates: number; readonly issuerRequests: number }
  | { readonly code: 'beyond-draft' | 'not-purged' };

/**
 * The handler `certification.purge-seller-certificates` (data design 10.4; sellers design 8.4). Rule
 * `system`, from the subscription on `sellers.seller-file-purged.v1`: deletes the certificates, the
 * requests for a missing issuer and their files of a seller whose application was purged, in one unit.
 * The only use case that deletes a submission or a request. It asks `sellers` for the lasting mark
 * first and never relies on the event alone. A seller with a certificate that was ever approved was
 * approved itself: nothing is deleted and it is logged as an error for a person (`sellers` purges no
 * such seller, and the database refuses too). The files follow the unit; the daily sweep of orphan
 * files takes what a crash left. Safe to repeat, and whether or not `identity` destroyed the key yet.
 */
export class PurgeSellerCertificates extends UseCase<
  PurgeSellerCertificatesInput,
  PurgeSellerCertificatesOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.purge-seller-certificates',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('PurgeSellerCertificates');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurgeSellerCertificatesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { sellerId, causeEventId }: PurgeSellerCertificatesInput,
  ): Promise<Result<PurgeSellerCertificatesOutput, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { draftCertificates, purgeMark, unitOfWork, vault, clock } = this.deps;
    const purged = await purgeMark.wasPurged(context, sellerId);
    const unit: Result<PurgedCertificates, 'beyond-draft' | 'not-purged'> = !purged
      ? err('not-purged')
      : await unitOfWork.run<PurgedCertificates, 'beyond-draft'>(market, async () => {
          const work = (await draftCertificates.workOf(market, [sellerId])).get(sellerId);
          if (work?.beyondDraft === true) return err('beyond-draft');
          return ok(
            await draftCertificates.purge(market, sellerId, { at: clock.now(), causeEventId }),
          );
        });
    const output: PurgeSellerCertificatesOutput = unit.ok
      ? {
          code: 'purged',
          certificates: unit.value.certificates,
          issuerRequests: unit.value.issuerRequests,
        }
      : { code: unit.error };
    this.#logger[unit.ok ? 'log' : 'error']({
      msg: `certification.purge-seller-certificates.${output.code}`,
      ...output,
      sellerId,
      eventId: causeEventId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    if (unit.ok) {
      await Promise.all(
        unit.value.objectKeys.map((key) => vault.discard(key).catch(() => undefined)),
      );
    }
    return ok(output);
  }
}
