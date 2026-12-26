import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase } from '../../../../platform/authz';
import type { AccessDeclaration, UseCaseGate } from '../../../../platform/authz';
import { SELLERS_TAX_REGISTRATION_MANAGE } from '../../contracts/permissions';
import { TaxEvidenceUploaded } from '../../domain/audit';
import type { TaxEvidenceType } from '../../domain/tax-registration-change';
import type { TaxEvidenceFile, TaxEvidenceRefusal } from '../ports/tax-evidence';
import { adminOnSeller, logOutcome, taxUnavailable } from '../tax-registration/tax-change-flow';
import { snapshotOf } from '../tax-registration/tax-evidence-support';
import type {
  EvidenceFailure,
  TaxEvidenceDependencies,
} from '../tax-registration/tax-evidence-support';

export interface TaxEvidenceUploadInput {
  readonly sellerId?: unknown;
  readonly bytes?: unknown;
}

export interface UploadedTaxEvidence {
  readonly id: Id<'TaxEvidenceFile'>;
  readonly mediaType: TaxEvidenceType;
  readonly byteSize: number;
}

/**
 * `sellers.tax-evidence-upload`: an admin adds a file for a tax registration change it is about to
 * prepare (ADR-0073 decision 10.4). Rule `permissions [sellers.tax-registration.manage]`, an admin
 * session, never acting as a seller. The bytes are judged by their content (a PDF or a picture),
 * scanned (no scanner or no clean answer: refused) and encrypted under the seller's key before
 * anything is kept. The row comes first and the object after it, so no object is ever without a row;
 * when storing it fails, the object is removed first (the store may have kept it) and then the row.
 * If that fails too the row stays, and the purge job removes both after a day, as it does every file
 * no change takes.
 */
export class TaxEvidenceUpload extends UseCase<
  TaxEvidenceUploadInput,
  UploadedTaxEvidence,
  EvidenceFailure | TaxEvidenceRefusal
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.tax-evidence-upload',
    rule: { kind: 'permissions', allOf: [SELLERS_TAX_REGISTRATION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxEvidenceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: TaxEvidenceUploadInput,
  ): Promise<Result<UploadedTaxEvidence, EvidenceFailure | TaxEvidenceRefusal>> {
    const result = await this.upload(context, input ?? {});
    logOutcome(context, 'sellers.tax-evidence-upload', result);
    return result;
  }

  private async upload(
    context: CallContext,
    input: TaxEvidenceUploadInput,
  ): Promise<Result<UploadedTaxEvidence, EvidenceFailure | TaxEvidenceRefusal>> {
    const who = adminOnSeller(context, input.sellerId);
    if (!who.ok) return who;
    if (!Buffer.isBuffer(input.bytes)) return err({ code: 'file.unreadable' });
    const { accountId, sellerId } = who.value;
    const { market } = context;
    const { unitOfWork, files, taxEvidence, taxEvidenceVault, audit, ids, clock } = this.deps;
    try {
      const known = await unitOfWork.run(
        market,
        async () => ok((await files.findById(market, sellerId)) !== null),
        { readOnly: true },
      );
      if (!known.ok) return err({ code: 'sellers.unavailable' });
      if (!known.value) return err({ code: 'file.not-found' });

      const inspected = await this.deps.taxEvidenceIntake.inspect(input.bytes);
      if (!inspected.ok) return inspected;
      const { mediaType, bytes } = inspected.value;
      const id = ids.next<'TaxEvidenceFile'>();
      const sealed = await taxEvidenceVault.seal(market, sellerId, id, bytes);
      if (!sealed.ok) return err({ code: 'sellers.unavailable' });
      const { stored, ...vaulted } = sealed.value;
      const file: TaxEvidenceFile = {
        ...vaulted,
        id,
        sellerId,
        changeId: null,
        mediaType,
        byteSize: bytes.length,
        uploadedBy: accountId,
        uploadedAt: clock.now(),
        purgedAt: null,
      };
      const added = await unitOfWork.run(market, async () => {
        await taxEvidence.add(market, file);
        await audit.record(
          context,
          TaxEvidenceUploaded.entry(sellerId, { after: snapshotOf(file) }),
        );
        return ok(undefined);
      });
      if (!added.ok) return err({ code: 'sellers.unavailable' });
      try {
        await taxEvidenceVault.put(file.objectKey, stored);
      } catch (error) {
        await taxEvidenceVault.discard(file.objectKey);
        await unitOfWork.run(market, async () => ok(await taxEvidence.removeUnused(market, id)));
        return taxUnavailable(context, 'evidence-not-stored', error);
      }
      return ok({ id, mediaType, byteSize: file.byteSize });
    } catch (error) {
      return taxUnavailable(context, 'evidence-upload-failed', error);
    }
  }
}
