import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  UNUSED_TAX_EVIDENCE_HOURS,
  type TaxEvidenceFile,
  type TaxEvidencePolicy,
  type TaxEvidenceRepository,
  type TaxEvidenceVault,
} from '../ports/tax-evidence';
import type { TaxRegistrationStore } from '../ports/tax-registration.store';
import { TAX_DRAFT_MINUTES } from '../tax-registration/tax-change-flow';

/** Files one run looks at of each kind; the next run takes the rest. */
export const PURGE_TAX_EVIDENCE_BATCH = 100;

export interface PurgeTaxEvidenceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly taxRecords: TaxRegistrationStore;
  readonly taxEvidence: TaxEvidenceRepository;
  readonly taxEvidenceVault: TaxEvidenceVault;
  readonly taxEvidencePolicy: TaxEvidencePolicy;
  readonly clock: Clock;
}

export interface PurgedTaxEvidence {
  readonly drafts: number;
  readonly unused: number;
  readonly expired: number;
  readonly failed: number;
}

/**
 * `sellers.purge-tax-evidence` (ADR-0073 decision 10.4), system actor, one Market per run: removes
 * prepared changes past their half hour, files that no change took within a day, and the content of
 * files whose period ended longer ago than the Market's retention period. The row of the last kind
 * stays with the time it was emptied. A Market without a retention
 * period, or whose rule is on hold or cannot be read, keeps its files. The rule is asked again before each
 * expired file, so that a hold stops a run under way. An
 * unused file loses its row first, so that a change that takes it meanwhile keeps both; an object
 * left behind by a failure cannot be read, because its key went with the row. An expired file loses
 * its object first, so that a failure is tried again by the next run. One file never stops the others.
 */
export class PurgeTaxEvidence extends UseCase<void, PurgedTaxEvidence, never> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.purge-tax-evidence',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('PurgeTaxEvidence');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurgeTaxEvidenceDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<PurgedTaxEvidence, never>> {
    const { market } = context;
    const { unitOfWork, taxRecords, taxEvidence, taxEvidencePolicy, clock } = this.deps;
    const now = clock.now();
    const days = await taxEvidencePolicy.retentionDays(context);

    const swept = await unitOfWork.run(market, async () =>
      ok(await taxRecords.purgeDrafts(market, now.subtract({ minutes: TAX_DRAFT_MINUTES }))),
    );
    const found = await unitOfWork.run(
      market,
      async () =>
        ok({
          unused: await taxEvidence.unusedBefore(
            market,
            // A change prepared in the last minutes may still name the file.
            now.subtract({ hours: UNUSED_TAX_EVIDENCE_HOURS, minutes: TAX_DRAFT_MINUTES }),
            PURGE_TAX_EVIDENCE_BATCH,
          ),
          expired:
            days === null
              ? []
              : await taxEvidence.endedBefore(
                  market,
                  now.subtract({ hours: 24 * days }),
                  PURGE_TAX_EVIDENCE_BATCH,
                ),
        }),
      { readOnly: true },
    );

    // Neither unit refuses; a fault throws and the run is tried again.
    if (!swept.ok) return swept;
    if (!found.ok) return found;

    let failed = 0;
    const each = async (
      files: readonly TaxEvidenceFile[],
      remove: (file: TaxEvidenceFile) => Promise<boolean>,
      mayGoOn: () => Promise<boolean> = () => Promise.resolve(true),
    ): Promise<number> => {
      let done = 0;
      for (const file of files) {
        if (!(await mayGoOn())) break;
        try {
          if (await remove(file)) done += 1;
        } catch (error) {
          failed += 1;
          this.#logger.error({
            msg: 'sellers.purge-tax-evidence.file-failed',
            error: error instanceof Error ? error.name : 'unknown',
            evidenceId: file.id,
            marketId: market.marketId,
            correlationId: context.correlationId,
          });
        }
      }
      return done;
    };
    const { taxEvidenceVault } = this.deps;
    /** One statement in a unit of its own; the object store is never called inside one. */
    const write = async (work: () => Promise<boolean>): Promise<boolean> => {
      const written = await unitOfWork.run<boolean, never>(market, async () => ok(await work()));
      return written.ok && written.value;
    };
    /** The files were listed by `days`: with no period, or a longer one, the rest is for the next run. */
    const periodStands = async (): Promise<boolean> => {
      const still = await taxEvidencePolicy.retentionDays(context);
      return still !== null && days !== null && still <= days;
    };
    const { unused, expired } = found.value;
    const purged = {
      drafts: swept.value,
      unused: await each(unused, async (file) => {
        if (!(await write(() => taxEvidence.removeUnused(market, file.id)))) return false;
        await taxEvidenceVault.discard(file.objectKey);
        return true;
      }),
      expired: await each(
        expired,
        async (file) => {
          await taxEvidenceVault.discard(file.objectKey);
          return write(() => taxEvidence.markPurged(market, file.id, now));
        },
        periodStands,
      ),
    };
    return ok({ ...purged, failed });
  }
}
