import { Logger } from '@nestjs/common';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_PHOTO_CUTOUT_MANAGE } from '../../contracts/permissions';
import {
  setPhotoCutout,
  type PhotoCutoutDependencies,
  type PhotoCutoutFailure,
  type PhotoCutoutView,
} from '../photo-cutout/photo-cutout-switch';

/** What the route documents and closes the body to. */
export { PHOTO_CUTOUT_BODY_KEYS } from '../photo-cutout/photo-cutout-switch';
export {
  CUTOUT_DAILY_CAP_MAX,
  CUTOUT_DAILY_CAP_MIN,
  CUTOUT_MODES,
} from '../ports/photo-studio.repository';

/** The body as it came: `{ mode, dailyCap, expectedVersion }`. */
export interface SetPhotoCutoutInput {
  readonly body?: unknown;
}

/**
 * `catalog.set-photo-cutout` (photo studio phase 2c-1): an admin switches the Market's photo
 * cutout engine (`off` or `local-cpu`) and sets its daily cap. Rule `permissions
 * [catalog.photo-cutout.manage]` (protected); admin population only, never in an acting-as
 * session; every change but switching off alone spends a fresh two-step code
 * (`catalog.photo-cutout.change`). The flow is {@link setPhotoCutout}.
 */
export class SetPhotoCutout extends UseCase<
  SetPhotoCutoutInput,
  PhotoCutoutView & { readonly changed: boolean },
  PhotoCutoutFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.set-photo-cutout',
    rule: { kind: 'permissions', allOf: [CATALOG_PHOTO_CUTOUT_MANAGE.key] },
  };

  readonly #logger = new Logger('SetPhotoCutout');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PhotoCutoutDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SetPhotoCutoutInput,
  ): Promise<Result<PhotoCutoutView & { readonly changed: boolean }, PhotoCutoutFailure>> {
    const result = await setPhotoCutout(this.deps, context, input?.body);
    this.#logger.log({
      msg: 'catalog.set-photo-cutout',
      code: result.ok ? (result.value.changed ? 'changed' : 'unchanged') : result.error.code,
      mode: result.ok ? result.value.mode : undefined,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }
}
