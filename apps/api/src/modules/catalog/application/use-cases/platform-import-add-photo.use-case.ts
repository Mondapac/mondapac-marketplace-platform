import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  CATALOG_PLATFORM_IMPORT_RUN,
  CATALOG_PLATFORM_PRODUCT_EDIT,
} from '../../contracts/permissions';
import { photoKeyOf } from '../../domain/platform-import/row-check';
import { MAX_STAGED_BYTES, MAX_STAGED_PHOTOS } from '../../domain/platform-import/photo-limits';
import { checkUploadData, type UploadDataFailure } from '../images/store-product-image';
import { importIdOf, type ImportCommonFailure } from '../platform-import/common';
import type { ImageProcessor, ImageRefusalCode } from '../ports/image-processor';
import type {
  ImportPhotoStore,
  PlatformImportPhotoRepository,
} from '../ports/platform-import-photo.repository';
import type { PlatformImportRepository } from '../ports/platform-import.repository';

export interface PlatformImportAddPhotoInput {
  readonly importId: unknown;
  /** The photo's file name as the page read it; matched without case, after the same cleaning as the file's. */
  readonly name: unknown;
  /** The photo as standard base64 text. */
  readonly data: unknown;
}

export type PlatformImportAddPhotoFailure =
  | ImportCommonFailure
  | UploadDataFailure
  | { readonly code: Exclude<ImageRefusalCode, 'file.busy'> }
  | { readonly code: 'import.photos-closed' }
  | { readonly code: 'import.photo-not-named' }
  | { readonly code: 'import.photos-limit' }
  | { readonly code: 'access.unavailable'; readonly retryAfterSeconds?: number };

export interface PlatformImportAddPhotoDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly importJobs: PlatformImportRepository;
  readonly photoJobs: PlatformImportPhotoRepository;
  readonly photoStore: ImportPhotoStore;
  readonly imageProcessor: ImageProcessor;
  readonly clock: Clock;
}

/** Matching names: the page cleans a file name the way the file's cells are cleaned. */
export function photoNameKey(name: unknown): string | null {
  if (typeof name !== 'string' || name.trim() === '') return null;
  const key = photoKeyOf(name);
  return key.length >= 1 && key.length <= 80 ? key : null;
}

/**
 * `platform-import.add-photo` (photo studio phase 3h; design 14, question Q8): the admin adds one
 * picture of a checked file, matched to the rows by file name. The server never opens a ZIP (the
 * page reads it) and never fetches a link. The picture is decoded once here, so a photo that
 * cannot be used (not JPEG/PNG/WebP, under 500 px, too many pixels) is refused now with the upload's
 * own code; it then waits in private object storage until the run creates the product of each row
 * that lists the name and sends it through the ordinary upload (studio on, lower queue priority).
 * Only while the job is `checked`; a name no ready row lists is `import.photo-not-named`; adding
 * the name again replaces the picture. At most 1,500 pictures and 400 MiB per import. Rule: the
 * keys `catalog.platform-import.run` and `catalog.platform-product.edit`; only the admin who
 * uploaded the file.
 */
export class PlatformImportAddPhoto extends UseCase<
  PlatformImportAddPhotoInput,
  { readonly name: string },
  PlatformImportAddPhotoFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.platform-import-add-photo',
    rule: {
      kind: 'permissions',
      allOf: [CATALOG_PLATFORM_IMPORT_RUN.key, CATALOG_PLATFORM_PRODUCT_EDIT.key],
    },
  };

  readonly #logger = new Logger('PlatformImportAddPhoto');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlatformImportAddPhotoDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PlatformImportAddPhotoInput,
  ): Promise<Result<{ readonly name: string }, PlatformImportAddPhotoFailure>> {
    const result = await this.#add(context, input);
    this.#logger.log({
      msg: 'catalog.platform-import-add-photo',
      code: result.ok ? 'added' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #add(
    context: CallContext,
    input: PlatformImportAddPhotoInput,
  ): Promise<Result<{ readonly name: string }, PlatformImportAddPhotoFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const fail = (path: string, code: string): Result<never, PlatformImportAddPhotoFailure> =>
      err({ code: 'validation.failed', fields: [{ path, code }] });
    if (typeof input !== 'object' || input === null) return fail('body', 'type');
    const id = importIdOf(input.importId);
    if (id === null) return fail('importId', 'format');
    const nameKey = photoNameKey(input.name);
    if (nameKey === null) return fail('name', 'format');
    const refused = checkUploadData(input.data);
    if (refused !== null) return err(refused);
    const bytes = Buffer.from(input.data as string, 'base64');
    const { deps } = this;
    // The caps are read again inside the recording unit, so two pictures sent at once cannot both
    // pass a check made before either was recorded (a replaced name frees its own size).
    const overLimit = async (): Promise<boolean> => {
      const staged = await deps.photoJobs.staged(market, id);
      const others = staged.filter((photo) => photo.nameKey !== nameKey);
      const total = others.reduce((sum, photo) => sum + photo.bytes, 0) + bytes.length;
      return others.length + 1 > MAX_STAGED_PHOTOS || total > MAX_STAGED_BYTES;
    };

    // Cheap checks first: the job is the admin's own and still checked, the name is listed, and the
    // caps leave room (a replaced name frees its own size).
    const precheck = await deps.unitOfWork.run<null, PlatformImportAddPhotoFailure>(
      market,
      async () => {
        const job = await deps.importJobs.find(market, id);
        if (job === null || job.startedByAccountId !== actor.accountId) {
          return err({ code: 'import.not-found' } as const);
        }
        if (job.state !== 'checked') return err({ code: 'import.photos-closed' } as const);
        const listed = await deps.photoJobs.listedNames(market, id);
        if (!listed.includes(nameKey)) return err({ code: 'import.photo-not-named' } as const);
        if (await overLimit()) return err({ code: 'import.photos-limit' } as const);
        return ok(null);
      },
      { readOnly: true },
    );
    if (!precheck.ok) return err(precheck.error);

    // The picture must be usable: decoded once now, the result dropped (the run does the real work).
    const decoded = await deps.imageProcessor.process(bytes, { jpegOnly: true });
    if (!decoded.ok) {
      if (decoded.error.code === 'file.busy') return err({ code: 'access.unavailable' });
      return err({ code: decoded.error.code });
    }

    // The row is recorded in a unit that checks the state again; the picture is written after it,
    // and the row is taken back when the write fails.
    const now = deps.clock.now();
    const recorded = await deps.unitOfWork.run<null, PlatformImportAddPhotoFailure>(
      market,
      async () => {
        const job = await deps.importJobs.find(market, id);
        if (job === null || job.startedByAccountId !== actor.accountId) {
          return err({ code: 'import.not-found' } as const);
        }
        if (job.state !== 'checked') return err({ code: 'import.photos-closed' } as const);
        if (await overLimit()) return err({ code: 'import.photos-limit' } as const);
        await deps.photoJobs.unstage(market, id, nameKey);
        const staged = await deps.photoJobs.stage(market, {
          jobId: id,
          nameKey,
          bytes: bytes.length,
          stagedAt: now,
        });
        return staged ? ok(null) : err({ code: 'access.unavailable' } as const);
      },
    );
    if (!recorded.ok) return err(recorded.error);
    try {
      await deps.photoStore.delete(market, id, nameKey);
      await deps.photoStore.put(market, id, nameKey, bytes);
    } catch {
      await deps.unitOfWork
        .run(market, async () => ok(await deps.photoJobs.unstage(market, id, nameKey)))
        .catch(() => undefined);
      return err({ code: 'access.unavailable' });
    }
    // A discard or a confirm between the recording and the write would leave the picture behind where
    // no purge looks, so the state is read once more and the picture taken back when it is not checked.
    const still = await deps.unitOfWork.run<boolean, PlatformImportAddPhotoFailure>(
      market,
      async () => ok((await deps.importJobs.find(market, id))?.state === 'checked'),
      { readOnly: true },
    );
    if (!still.ok || !still.value) {
      await deps.photoStore.delete(market, id, nameKey).catch(() => undefined);
      await deps.unitOfWork
        .run(market, async () => ok(await deps.photoJobs.unstage(market, id, nameKey)))
        .catch(() => undefined);
      return err(still.ok ? { code: 'import.photos-closed' } : still.error);
    }
    return ok({ name: nameKey });
  }
}
