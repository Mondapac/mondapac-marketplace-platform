import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_PHOTO_CUTOUT_MANAGE } from '../../contracts/permissions';
import {
  viewPhotoStudioReprocess,
  type PhotoStudioReprocessDependencies,
  type PhotoStudioReprocessFailure,
  type PhotoStudioReprocessView,
} from '../photo-cutout/studio-reprocess-admin';

export type { PhotoStudioReprocessView };

/**
 * `catalog.view-photo-studio-reprocess` (photo studio phase 3b): an admin holding the key of the
 * Photo studio page (`catalog.photo-cutout.manage`, protected) reads what Re-process all would do:
 * the photos waiting for the current settings version, the legacy ones and the rough time. Admin
 * population only (checked in the flow).
 */
export class ViewPhotoStudioReprocess extends UseCase<
  Record<string, never>,
  PhotoStudioReprocessView,
  PhotoStudioReprocessFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.view-photo-studio-reprocess',
    rule: { kind: 'permissions', allOf: [CATALOG_PHOTO_CUTOUT_MANAGE.key] },
  };

  readonly #logger = new Logger('ViewPhotoStudioReprocess');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PhotoStudioReprocessDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<PhotoStudioReprocessView, PhotoStudioReprocessFailure>> {
    const result = await viewPhotoStudioReprocess(this.deps, context);
    this.#logger.log({
      msg: 'catalog.view-photo-studio-reprocess',
      code: result.ok ? 'read' : result.error.code,
      waiting: result.ok ? result.value.waiting : undefined,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
