import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_PHOTO_CUTOUT_MANAGE } from '../../contracts/permissions';
import type { PhotoCutoutDependencies } from '../photo-cutout/photo-cutout-switch';
import {
  setPhotoStudioSettings,
  type PhotoStudioSettingsFailure,
  type PhotoStudioSettingsView,
} from '../photo-cutout/photo-studio-settings';

/** What the route documents and closes the body to. */
export {
  PHOTO_STUDIO_SETTINGS_BODY_KEYS,
  STUDIO_FILL_PERCENT_MAX,
  STUDIO_FILL_PERCENT_MIN,
  STUDIO_STRENGTH_MAX,
  STUDIO_STRENGTH_MIN,
} from '../photo-cutout/photo-studio-settings';

/** The body as it came. */
export interface SetPhotoStudioSettingsInput {
  readonly body?: unknown;
}

/**
 * `catalog.set-photo-studio-settings` (photo studio phase 3a): an admin sets the Market's studio
 * settings. Rule `permissions [catalog.photo-cutout.manage]` (protected); admin population only,
 * never in an acting-as session; every change but switching the studio off alone spends a fresh
 * two-step code (`catalog.photo-studio.change`). The flow is {@link setPhotoStudioSettings}.
 */
export class SetPhotoStudioSettings extends UseCase<
  SetPhotoStudioSettingsInput,
  PhotoStudioSettingsView & { readonly changed: boolean },
  PhotoStudioSettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.set-photo-studio-settings',
    rule: { kind: 'permissions', allOf: [CATALOG_PHOTO_CUTOUT_MANAGE.key] },
  };

  readonly #logger = new Logger('SetPhotoStudioSettings');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PhotoCutoutDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SetPhotoStudioSettingsInput,
  ): Promise<
    Result<PhotoStudioSettingsView & { readonly changed: boolean }, PhotoStudioSettingsFailure>
  > {
    const result = await setPhotoStudioSettings(this.deps, context, input?.body);
    this.#logger.log({
      msg: 'catalog.set-photo-studio-settings',
      code: result.ok ? (result.value.changed ? 'changed' : 'unchanged') : result.error.code,
      enabled: result.ok ? result.value.enabled : undefined,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
