import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase } from '../../../../platform/authz';
import type { AccessDeclaration, UseCaseGate } from '../../../../platform/authz';
import { SELLERS_TAX_REGISTRATION_VIEW } from '../../contracts/permissions';
import { TaxEvidenceDownloaded } from '../../domain/audit';
import type { TaxEvidenceType } from '../../domain/tax-registration-change';
import { adminOnSeller, logOutcome, taxUnavailable } from '../tax-registration/tax-change-flow';
import { evidenceIdOf, snapshotOf } from '../tax-registration/tax-evidence-support';
import type {
  EvidenceFailure,
  TaxEvidenceDependencies,
  TaxEvidenceFileInput,
} from '../tax-registration/tax-evidence-support';

export interface DownloadedTaxEvidence {
  readonly mediaType: TaxEvidenceType;
  readonly bytes: Buffer;
}

/**
 * `sellers.tax-evidence-download`: an admin opens an evidence file. Rule `permissions
 * [sellers.tax-registration.view]`, an admin session, never acting as a seller. A file no change has
 * used is only its uploader's. The audit row is written before the bytes are sent; refused, nothing
 * is. A file past its retention period is not found.
 */
export class TaxEvidenceDownload extends UseCase<
  TaxEvidenceFileInput,
  DownloadedTaxEvidence,
  EvidenceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.tax-evidence-download',
    rule: { kind: 'permissions', allOf: [SELLERS_TAX_REGISTRATION_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxEvidenceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: TaxEvidenceFileInput,
  ): Promise<Result<DownloadedTaxEvidence, EvidenceFailure>> {
    const result = await this.download(context, input ?? {});
    logOutcome(context, 'sellers.tax-evidence-download', result);
    return result;
  }

  private async download(
    context: CallContext,
    input: TaxEvidenceFileInput,
  ): Promise<Result<DownloadedTaxEvidence, EvidenceFailure>> {
    const who = adminOnSeller(context, input.sellerId);
    if (!who.ok) return who;
    const id = evidenceIdOf(input.evidenceId);
    if (id === null) return err({ code: 'tax.evidence-not-found' });
    const { accountId, sellerId } = who.value;
    const { market } = context;
    const { unitOfWork, taxEvidence, taxEvidenceVault, audit } = this.deps;
    try {
      const found = await unitOfWork.run(
        market,
        async () => ok((await taxEvidence.find(market, sellerId, [id]))[0] ?? null),
        { readOnly: true },
      );
      if (!found.ok) return err({ code: 'sellers.unavailable' });
      const file = found.value;
      if (
        file === null ||
        file.purgedAt !== null ||
        (file.changeId === null && file.uploadedBy !== accountId)
      ) {
        return err({ code: 'tax.evidence-not-found' });
      }
      const opened = await taxEvidenceVault.open(market, sellerId, file);
      if (!opened.ok) return err({ code: 'sellers.unavailable' });
      if (opened.value === null) return err({ code: 'tax.evidence-not-found' });
      const recorded = await unitOfWork.run(market, async () => {
        await audit.record(
          context,
          TaxEvidenceDownloaded.entry(sellerId, {
            after: { ...snapshotOf(file), changeId: file.changeId },
          }),
        );
        return ok(undefined);
      });
      if (!recorded.ok) return err({ code: 'sellers.unavailable' });
      return ok({ mediaType: file.mediaType, bytes: opened.value });
    } catch (error) {
      return taxUnavailable(context, 'evidence-download-failed', error);
    }
  }
}
