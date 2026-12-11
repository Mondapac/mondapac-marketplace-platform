import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  CATALOG_PLATFORM_IMPORT_RUN,
  CATALOG_PLATFORM_PRODUCT_EDIT,
} from '../../contracts/permissions';
import { MAX_STAGED_BYTES, MAX_STAGED_PHOTOS } from '../../domain/platform-import/photo-limits';
import { importIdOf, type ImportCommonFailure } from '../platform-import/common';
import type { PlatformImportPhotoRepository } from '../ports/platform-import-photo.repository';
import type { PlatformImportRepository } from '../ports/platform-import.repository';

export interface PlatformImportPhotosOutput {
  /** The names the file's rows list, as lower-case keys, each with whether a picture is staged. */
  readonly names: readonly { readonly name: string; readonly staged: boolean }[];
  /** Staged names no row lists any more are not possible; this counts the pictures held. */
  readonly stagedCount: number;
  readonly stagedBytes: number;
  readonly maxPhotos: number;
  readonly maxBytes: number;
  /** True while the file is only checked: pictures may be added or replaced. */
  readonly open: boolean;
}

export interface PlatformImportPhotosDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly importJobs: PlatformImportRepository;
  readonly photoJobs: PlatformImportPhotoRepository;
}

/**
 * `platform-import.photos` (photo studio phase 3h): the photo names a checked file asks for and which
 * of them already have a picture, so the page can match a ZIP or several pictures by file name.
 * Rule: the keys `catalog.platform-import.run` and `catalog.platform-product.edit`; only the admin
 * who uploaded the file (another's job is `import.not-found`). One read-only unit.
 */
export class PlatformImportPhotos extends UseCase<
  { readonly importId: unknown },
  PlatformImportPhotosOutput,
  ImportCommonFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.platform-import-photos',
    rule: {
      kind: 'permissions',
      allOf: [CATALOG_PLATFORM_IMPORT_RUN.key, CATALOG_PLATFORM_PRODUCT_EDIT.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlatformImportPhotosDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly importId: unknown },
  ): Promise<Result<PlatformImportPhotosOutput, ImportCommonFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const id = importIdOf(input?.importId);
    if (id === null) {
      return err({ code: 'validation.failed', fields: [{ path: 'importId', code: 'format' }] });
    }
    const { deps } = this;
    const read = await deps.unitOfWork.run<PlatformImportPhotosOutput, ImportCommonFailure>(
      market,
      async () => {
        const job = await deps.importJobs.find(market, id);
        if (
          job === null ||
          job.startedByAccountId !== actor.accountId ||
          job.state === 'discarded'
        ) {
          return err({ code: 'import.not-found' } as const);
        }
        const [listed, staged] = await Promise.all([
          deps.photoJobs.listedNames(market, id),
          deps.photoJobs.staged(market, id),
        ]);
        const have = new Set(staged.map((photo) => photo.nameKey));
        return ok({
          names: listed.map((name) => ({ name, staged: have.has(name) })),
          stagedCount: staged.length,
          stagedBytes: staged.reduce((sum, photo) => sum + photo.bytes, 0),
          maxPhotos: MAX_STAGED_PHOTOS,
          maxBytes: MAX_STAGED_BYTES,
          open: job.state === 'checked',
        });
      },
      { readOnly: true },
    );
    return read.ok ? read : err(read.error);
  }
}
