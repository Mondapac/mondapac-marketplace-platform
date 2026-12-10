import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_PHOTO_CUTOUT_MANAGE } from '../../contracts/permissions';
import type { PhotoCutoutDependencies } from '../photo-cutout/photo-cutout-switch';
import {
  viewPhotoStudioSettings,
  type PhotoStudioSettingsFailure,
  type PhotoStudioSettingsView,
} from '../photo-cutout/photo-studio-settings';

export type { PhotoStudioSettingsView };

/**
 * `catalog.view-photo-studio-settings` (photo studio phase 3a): an admin holding the key of the
 * Photo studio page (`catalog.photo-cutout.manage`, protected) reads the Market's studio settings.
 * Admin population only (checked in the flow).
 */
export class ViewPhotoStudioSettings extends UseCase<
  Record<string, never>,
  PhotoStudioSettingsView,
  PhotoStudioSettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.view-photo-studio-settings',
    rule: { kind: 'permissions', allOf: [CATALOG_PHOTO_CUTOUT_MANAGE.key] },
  };

  readonly #logger = new Logger('ViewPhotoStudioSettings');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PhotoCutoutDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<PhotoStudioSettingsView, PhotoStudioSettingsFailure>> {
    const result = await viewPhotoStudioSettings(this.deps, context);
    this.#logger.log({
      msg: 'catalog.view-photo-studio-settings',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
