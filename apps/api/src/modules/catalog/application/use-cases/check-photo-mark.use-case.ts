import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  checkPhotoMark,
  type CheckPhotoRefusal,
} from '../../../../platform/images/check-photo-mark';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PHOTO_CUTOUT_MANAGE } from '../../contracts/permissions';
import { isActingAsSession } from '../acting-as';
import { checkUploadData } from '../images/store-product-image';
import type { PhotoMarkOwner, PhotoMarkReader } from '../ports/photo-mark.reader';

/** The body, closed: the picture as standard base64 text (at most 4 MB once decoded). */
export const CHECK_PHOTO_MARK_BODY_KEYS = ['data'] as const;

export interface CheckPhotoMarkInput {
  readonly data?: unknown;
}

/**
 * What the check found. `found`: the number read back and the photo it belongs to. `unknown`: a
 * number read back that no photo of this Market holds (another Market's, or a picture of chance).
 * `none`: no mark in the file at this size (never marked, resized, cropped, or another picture).
 * `clarity` (0 to 1) says how well the hidden votes agreed; the size is the file's.
 */
export type PhotoMarkCheck =
  | {
      readonly result: 'found';
      readonly mark: number;
      readonly owner: PhotoMarkOwner;
      readonly clarity: number;
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly result: 'unknown';
      readonly mark: number;
      readonly clarity: number;
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly result: 'none';
      readonly clarity: number;
      readonly width: number;
      readonly height: number;
    };

export type CheckPhotoMarkFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable'; readonly retryAfterSeconds?: number }
  | { readonly code: 'file.too-large' }
  | { readonly code: Exclude<CheckPhotoRefusal, 'file.busy'> }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface CheckPhotoMarkDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly photoMarks: PhotoMarkReader;
}

/**
 * `catalog.check-photo-mark` (photo studio 3g, part 2; admin Settings › Photo studio › Check a
 * photo): an admin holding the page's key (`catalog.photo-cutout.manage`, protected) gives a picture
 * found elsewhere; the invisible mark is read from it and the photo, product and seller it belongs
 * to are answered. Admin population only, never in an acting-as session. Nothing is stored or
 * audited (a read); the file is decoded with the upload's bounds and dropped. A second check while
 * one runs on the process is `access.unavailable` (retry in 2 s).
 */
export class CheckPhotoMark extends UseCase<
  CheckPhotoMarkInput,
  PhotoMarkCheck,
  CheckPhotoMarkFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.check-photo-mark',
    rule: { kind: 'permissions', allOf: [CATALOG_PHOTO_CUTOUT_MANAGE.key] },
  };

  readonly #logger = new Logger('CheckPhotoMark');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CheckPhotoMarkDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CheckPhotoMarkInput,
  ): Promise<Result<PhotoMarkCheck, CheckPhotoMarkFailure>> {
    const result = await this.#check(context, input);
    this.#logger.log({
      msg: 'catalog.check-photo-mark',
      code: result.ok ? result.value.result : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #check(
    context: CallContext,
    input: CheckPhotoMarkInput,
  ): Promise<Result<PhotoMarkCheck, CheckPhotoMarkFailure>> {
    const { actor, market } = context;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'admin' ||
      isActingAsSession(actor)
    ) {
      return err({ code: 'access.denied' });
    }
    const refused = checkUploadData(input?.data);
    if (refused !== null) return err(refused);
    const read = await checkPhotoMark(Buffer.from(input.data as string, 'base64'));
    if (!read.ok) {
      return read.error.code === 'file.busy'
        ? err({ code: 'access.unavailable', retryAfterSeconds: 2 })
        : err({ code: read.error.code });
    }
    const { mark, clarity, width, height } = read.value;
    if (mark === null) return ok({ result: 'none', clarity, width, height });
    const owner = await this.deps.unitOfWork
      .run<PhotoMarkOwner | null, never>(
        market,
        async () => ok(await this.deps.photoMarks.ownerOf(market, mark)),
        { readOnly: true },
      )
      .catch(() => null);
    if (owner === null || !owner.ok) return err({ code: 'access.unavailable' });
    if (owner.value === null) return ok({ result: 'unknown', mark, clarity, width, height });
    return ok({ result: 'found', mark, owner: owner.value, clarity, width, height });
  }
}
