import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  STUDIO_REPROCESS_BATCH_MAX,
  STUDIO_REPROCESS_BATCH_MIN,
  queueStudioReprocess,
  type StudioReprocessDependencies,
  type StudioReprocessRun,
} from '../photo-cutout/studio-reprocess';

export interface ReprocessPhotoStudioInput {
  /** The most photos this run queues (the batch cap); run again for the rest. */
  readonly batch: number;
}

export type ReprocessPhotoStudioFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'validation.failed' }
  /** The Market's studio is off (or was never set up): nothing to re-process with. */
  | { readonly code: 'studio.off' };

/**
 * `catalog.reprocess-photo-studio` (photo studio phase 3b): the operator's Re-process all. Queues
 * a studio job at the Market's current settings version for each clean photo that has none, at
 * most `batch`, at the lowest queue priority; legacy photos (no master) included. Resumes by
 * running again. Rule `system`, run by the operator command
 * `reprocess-photo-studio --market <id> --batch <n>`; the admin button is its own use case.
 */
export class ReprocessPhotoStudio extends UseCase<
  ReprocessPhotoStudioInput,
  StudioReprocessRun,
  ReprocessPhotoStudioFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.reprocess-photo-studio',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('ReprocessPhotoStudio');

  constructor(
    gate: UseCaseGate,
    private readonly deps: StudioReprocessDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReprocessPhotoStudioInput,
  ): Promise<Result<StudioReprocessRun, ReprocessPhotoStudioFailure>> {
    // Defence in depth: the gate already holds the `system` rule; a slip in it must not let a
    // person queue every photo without the admin route's two-step code.
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { batch } = input;
    if (
      !Number.isInteger(batch) ||
      batch < STUDIO_REPROCESS_BATCH_MIN ||
      batch > STUDIO_REPROCESS_BATCH_MAX
    ) {
      return err({ code: 'validation.failed' });
    }
    const { market } = context;
    const { deps } = this;
    const settings = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.photoStudio.currentSettings(market)),
      { readOnly: true },
    );
    if (!settings.ok) return err({ code: 'access.unavailable' });
    if (settings.value === null || !settings.value.enabled) return err({ code: 'studio.off' });
    const run = await queueStudioReprocess(deps, market, settings.value.version, batch);
    if (!run.ok) return err({ code: 'access.unavailable' });
    this.#logger.log({
      msg: 'catalog.reprocess-photo-studio',
      ...run.value,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(run.value);
  }
}
