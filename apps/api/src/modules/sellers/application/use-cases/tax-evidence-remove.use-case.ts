import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase } from '../../../../platform/authz';
import type { AccessDeclaration, UseCaseGate } from '../../../../platform/authz';
import { SELLERS_TAX_REGISTRATION_MANAGE } from '../../contracts/permissions';
import { TaxEvidenceRemoved } from '../../domain/audit';
import type { TaxEvidenceFile } from '../ports/tax-evidence';
import { adminOnSeller, logOutcome, taxUnavailable } from '../tax-registration/tax-change-flow';
import { evidenceIdOf, snapshotOf } from '../tax-registration/tax-evidence-support';
import type {
  EvidenceFailure,
  TaxEvidenceDependencies,
  TaxEvidenceFileInput,
} from '../tax-registration/tax-evidence-support';

/**
 * `sellers.tax-evidence-remove`: an admin takes back a file of its own that no change has used yet.
 * Rule `permissions [sellers.tax-registration.manage]`. A file of a change is never removed here:
 * only its retention period does that.
 */
export class TaxEvidenceRemove extends UseCase<TaxEvidenceFileInput, void, EvidenceFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.tax-evidence-remove',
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
    input: TaxEvidenceFileInput,
  ): Promise<Result<void, EvidenceFailure>> {
    const result = await this.remove(context, input ?? {});
    logOutcome(context, 'sellers.tax-evidence-remove', result);
    return result;
  }

  private async remove(
    context: CallContext,
    input: TaxEvidenceFileInput,
  ): Promise<Result<void, EvidenceFailure>> {
    const who = adminOnSeller(context, input.sellerId);
    if (!who.ok) return who;
    const id = evidenceIdOf(input.evidenceId);
    if (id === null) return err({ code: 'tax.evidence-not-found' });
    const { accountId, sellerId } = who.value;
    const { market } = context;
    const { unitOfWork, taxEvidence, taxEvidenceVault, audit } = this.deps;
    try {
      const removed = await unitOfWork.run<TaxEvidenceFile, EvidenceFailure>(market, async () => {
        const [file] = await taxEvidence.find(market, sellerId, [id]);
        if (file === undefined || file.uploadedBy !== accountId) {
          return err({ code: 'tax.evidence-not-found' });
        }
        if (!(await taxEvidence.removeUnused(market, id))) {
          return err({ code: 'tax.evidence-not-found' });
        }
        await audit.record(
          context,
          TaxEvidenceRemoved.entry(sellerId, { before: snapshotOf(file) }),
        );
        return ok(file);
      });
      if (!removed.ok) return removed;
      try {
        await taxEvidenceVault.discard(removed.value.objectKey);
      } catch (error) {
        // The file is gone for everybody: its key went with the row, so what is left cannot be read.
        taxUnavailable(context, 'evidence-object-left', error);
      }
      return ok(undefined);
    } catch (error) {
      return taxUnavailable(context, 'evidence-remove-failed', error);
    }
  }
}
