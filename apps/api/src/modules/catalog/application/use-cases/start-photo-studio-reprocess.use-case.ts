import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_PHOTO_CUTOUT_MANAGE } from '../../contracts/permissions';
import {
  startPhotoStudioReprocess,
  type PhotoStudioReprocessDependencies,
  type PhotoStudioReprocessFailure,
  type PhotoStudioReprocessStarted,
} from '../photo-cutout/studio-reprocess-admin';

export {
  PHOTO_STUDIO_REPROCESS_BODY_KEYS,
  STUDIO_REPROCESS_PRESS_MAX,
} from '../photo-cutout/studio-reprocess-admin';
export type { PhotoStudioReprocessStarted };

/** The body as it came. */
export interface StartPhotoStudioReprocessInput {
  readonly body?: unknown;
}

/**
 * `catalog.start-photo-studio-reprocess` (photo studio phase 3b): an admin presses Re-process all.
 * Rule `permissions [catalog.photo-cutout.manage]` (protected); admin population only, never in an
 * acting-as session; spends a fresh two-step code (`catalog.photo-studio.reprocess`) when a photo
 * waits. The flow is {@link startPhotoStudioReprocess}.
 */
export class StartPhotoStudioReprocess extends UseCase<
  StartPhotoStudioReprocessInput,
  PhotoStudioReprocessStarted,
  PhotoStudioReprocessFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.start-photo-studio-reprocess',
    rule: { kind: 'permissions', allOf: [CATALOG_PHOTO_CUTOUT_MANAGE.key] },
  };

  readonly #logger = new Logger('StartPhotoStudioReprocess');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PhotoStudioReprocessDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StartPhotoStudioReprocessInput,
  ): Promise<Result<PhotoStudioReprocessStarted, PhotoStudioReprocessFailure>> {
    const result = await startPhotoStudioReprocess(this.deps, context, input?.body);
    this.#logger.log({
      msg: 'catalog.start-photo-studio-reprocess',
      code: result.ok ? 'started' : result.error.code,
      ...(result.ok ? result.value : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
