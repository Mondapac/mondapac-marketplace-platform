import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AdminJobContext,
  type JobCallContexts,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { ProductFamilyResolver } from '../attributes/product-family-resolver';
import { mapColumns, type MappedColumns } from '../../domain/platform-import/columns';
import { readImportFile, type ParsedRow } from '../../domain/platform-import/import-file';
import { IMPORT_LIMITS } from '../../domain/platform-import/limits';
import {
  type ImportJob,
  type ImportRowRecord,
  type StopReason,
} from '../../domain/platform-import/platform-import-job';
import { checkRow, type CheckEnvironment } from '../../domain/platform-import/row-check';
import { PlatformImportFinished } from '../../domain/events';
import {
  readCheckEnvironment,
  type CheckEnvironmentDependencies,
} from '../platform-import/check-environment';
import {
  BATCH,
  failureActionOf,
  GIVE_UP_AFTER_HOURS,
  LEASE_SECONDS,
  MAX_WAIT_SECONDS,
  reasonOf,
  RETRY_SECONDS,
} from '../import-jobs/run-policy';
import type { ImportFileParsers } from '../ports/import-file-parsers';
import type { ImportFileStore } from '../ports/import-file-store';
import type {
  ImportPhotoStore,
  PlatformImportPhotoRepository,
} from '../ports/platform-import-photo.repository';
import type { PlatformImportRepository } from '../ports/platform-import.repository';
import type { ProductRepository } from '../ports/product.repository';
import type { PlatformImportRowSave } from './platform-import-row-save.use-case';
import type { PlatformImportRowSubmit } from './platform-import-row-submit.use-case';
import type { PlatformProductCreate } from './platform-product-create.use-case';
import type { PlatformProductImageList } from './platform-product-image-list.use-case';
import type { PlatformProductImageUpload } from './platform-product-image-upload.use-case';

export interface PlatformImportRunInput {
  /** How long one turn may take (milliseconds). The job's own bound is 10 minutes. */
  readonly budgetMs: number;
}

export type PlatformImportRunOutput =
  | { readonly ran: false }
  | {
      readonly ran: true;
      readonly outcome: 'finished' | 'stopped' | 'queued';
      readonly added: number;
      readonly failed: number;
    };

export type PlatformImportRunFailure = { readonly code: 'access.denied' };

export interface PlatformImportRunDependencies extends CheckEnvironmentDependencies {
  readonly familyResolver: ProductFamilyResolver;
  readonly importJobs: PlatformImportRepository;
  readonly importFiles: ImportFileStore;
  readonly importParsers: ImportFileParsers;
  readonly products: ProductRepository;
  readonly outbox: OutboxWriter;
  readonly clock: Clock;
  readonly jobContexts: JobCallContexts;
  readonly platformCreate: PlatformProductCreate;
  /** The draft save of an import row: `platform-product.save-draft` without the interactive limit. */
  readonly rowSave: PlatformImportRowSave;
  /** The submit of an import row: publishes, and for Inactive pauses in the same unit. */
  readonly rowSubmit: PlatformImportRowSubmit;
  /** The staged pictures of the photo step (photo studio phase 3h). */
  readonly photoJobs: PlatformImportPhotoRepository;
  readonly photoStore: ImportPhotoStore;
  /** `platform-product.upload-image` built without the interactive save budget, studio priority 1. */
  readonly imageUpload: PlatformProductImageUpload;
  /** `platform-product.list-images`: what a retried row's product already holds. */
  readonly imageList: PlatformProductImageList;
}

/** What happened to one row. */
type RowOutcome =
  | { readonly kind: 'added'; readonly productId: string; readonly productCode: string }
  | { readonly kind: 'failed'; readonly code: string }
  | { readonly kind: 'wait'; readonly seconds: number }
  | { readonly kind: 'transient' }
  | { readonly kind: 'stop'; readonly reason: StopReason };

/**
 * `platform-import.run` (catalog design 14a; handoff steps 6 and 7): the worker's turn on one
 * confirmed import. Rule `system`, as every job; the work is done **as the admin who started the
 * import**: the job's kept identity (account and session ids) is resumed by `identity` into an
 * authenticated admin actor, only while that person is still an active admin of the Market, and each
 * row then goes through the same use cases the product editor does, so each is gated again by
 * the admin's own permissions (a role taken away stops the next call: `access-lost`).
 *
 * Per row, in file order: the row is **checked again** against the facts of now (a category
 * deactivated since the check fails that row, not the import); then `platform-product.create`,
 * `platform-import.row-save` (the draft save with the claim-text control and the attribute schema,
 * without the interactive draft-save limit; a text it refuses fails the row) and
 * `platform-import.row-submit` (publishes a PLATFORM revision at once; for **Inactive** it pauses
 * the product in the same unit, so a product of an import is never visible published; Active
 * leaves it published). The run's own bounds replace the interactive limits (design 14a, "Limits
 * of a run"). The import writes no handling, attestation or tag: it has no input for them.
 *
 * A turn ends when the file is done (`finished`), when time is up or a rate window must pass (back
 * to `queued`), or when it cannot go on (`stopped` with a reason; "Retry the rest" resumes it). The
 * product of a row is recorded the moment it exists, so a retry never creates a second one. The
 * finish writes one event, `catalog.platform-import-finished.v1`, for the admins' notice.
 */
export class PlatformImportRun extends UseCase<
  PlatformImportRunInput,
  PlatformImportRunOutput,
  PlatformImportRunFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.platform-import-run',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('PlatformImportRun');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PlatformImportRunDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PlatformImportRunInput,
  ): Promise<Result<PlatformImportRunOutput, PlatformImportRunFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { deps } = this;
    const { market } = context;
    const startedAt = deps.clock.now();
    const claimed = await this.#write(context, () =>
      deps.importJobs.claim(market, startedAt, startedAt.add({ seconds: LEASE_SECONDS })),
    );
    if (claimed === null) return ok({ ran: false });

    let outcome: PlatformImportRunOutput;
    try {
      outcome = await this.#turn(context, claimed, startedAt.epochMilliseconds + input.budgetMs);
    } catch (error) {
      // An unexpected fault: the job goes back to the queue for another turn, never lost in `running`.
      this.#logger.error({
        msg: 'catalog.platform-import-run',
        code: 'turn-failed',
        reason: error instanceof Error ? error.name : 'unknown',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      await this.#end(context, claimed, {
        state: 'queued',
        notBefore: deps.clock.now().add({ seconds: RETRY_SECONDS }),
      }).catch(() => undefined);
      return ok({
        ran: true,
        outcome: 'queued',
        added: claimed.addedRows,
        failed: claimed.failedRows,
      });
    }
    this.#logger.log({
      msg: 'catalog.platform-import-run',
      code: outcome.ran ? outcome.outcome : 'idle',
      ...(outcome.ran ? { added: outcome.added, failed: outcome.failed } : {}),
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(outcome);
  }

  /** One unit with one repository call, for a write that stands alone. */
  async #write<T>(context: CallContext, work: () => Promise<T>): Promise<T> {
    const done = await this.deps.unitOfWork.run(context.market, async () => ok(await work()), {
      timeoutMs: 30_000,
    });
    if (!done.ok) throw new Error('platform-import-run: the unit failed');
    return done.value;
  }

  /** Ends the turn and, for a finish or a stop, writes the event in the same unit. */
  async #end(
    context: CallContext,
    job: ImportJob,
    next:
      | { readonly state: 'queued'; readonly notBefore: Temporal.Instant | null }
      | { readonly state: 'finished' }
      | { readonly state: 'stopped'; readonly reason: StopReason },
  ): Promise<void> {
    const { deps } = this;
    const { market } = context;
    const now = deps.clock.now();
    await this.#write(context, async () => {
      const version = await deps.importJobs.endTurn(
        market,
        job.id,
        next.state === 'finished' ? { state: 'finished', now } : next,
      );
      if (version === null || next.state === 'queued') return;
      // Counts as they stand after the last row of this turn.
      const current = await deps.importJobs.find(market, job.id);
      await deps.outbox.append(context, [
        PlatformImportFinished.record({
          aggregateId: job.id,
          aggregateVersion: version,
          occurredAt: now,
          payload: {
            importId: job.id,
            outcome: next.state === 'finished' ? 'completed' : 'stopped',
            added: current?.addedRows ?? job.addedRows,
            failed: current?.failedRows ?? job.failedRows,
          },
        }),
      ]);
    });
  }

  async #turn(
    context: CallContext,
    job: ImportJob,
    deadlineMs: number,
  ): Promise<PlatformImportRunOutput> {
    const { deps } = this;
    const { market } = context;
    const done = (outcome: 'finished' | 'stopped' | 'queued'): PlatformImportRunOutput => ({
      ran: true,
      outcome,
      added: job.addedRows,
      failed: job.failedRows,
    });
    const stop = async (reason: StopReason): Promise<PlatformImportRunOutput> => {
      await this.#end(context, job, { state: 'stopped', reason });
      return done('stopped');
    };
    const wait = async (seconds: number): Promise<PlatformImportRunOutput> => {
      await this.#end(context, job, {
        state: 'queued',
        notBefore: deps.clock.now().add({ seconds }),
      });
      return done('queued');
    };

    // The admin who started it, if they are still an active admin of this Market.
    const admin = await deps.jobContexts.asAdmin(context, {
      accountId: job.startedByAccountId,
      sessionId: job.startedBySessionId,
    });
    if (admin === null) return stop('access-lost');

    // The file: it must still be the one that was checked.
    let bytes: Buffer | null;
    try {
      bytes = await deps.importFiles.get(job.fileKey);
    } catch {
      return wait(RETRY_SECONDS);
    }
    if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== job.fileSha256) {
      return stop('file-missing');
    }
    const table = await readImportFile(bytes, IMPORT_LIMITS, deps.importParsers);
    if (!table.ok) return stop('file-missing');
    const columns = mapColumns(table.value.header);
    if (!columns.ok) return stop('file-missing');
    const env = await readCheckEnvironment(deps, market, deps.familyResolver);
    if (!env.ok) return wait(RETRY_SECONDS);
    const byNumber = new Map<number, ParsedRow>(
      table.value.rows.map((row) => [row.rowNumber, row]),
    );

    // The names that have a staged picture: read once per turn (the photo step closed at the confirm).
    const stagedNames = new Set(
      (await this.#write(context, () => deps.photoJobs.staged(market, job.id))).map(
        (photo) => photo.nameKey,
      ),
    );

    let added = job.addedRows;
    let failed = job.failedRows;
    const startAs = job.startAs ?? 'inactive';
    for (;;) {
      const pending = await this.#write(context, () =>
        deps.importJobs.pendingRows(market, job.id, BATCH),
      );
      if (pending.length === 0) {
        await this.#end(context, job, { state: 'finished' });
        return { ran: true, outcome: 'finished', added, failed };
      }
      if (deps.clock.now().epochMilliseconds >= deadlineMs) {
        await this.#end(context, job, { state: 'queued', notBefore: null });
        return { ran: true, outcome: 'queued', added, failed };
      }
      const leased = await this.#write(context, () =>
        deps.importJobs.renewLease(
          market,
          job.id,
          deps.clock.now().add({ seconds: LEASE_SECONDS }),
        ),
      );
      // Another runner took the job over (our lease had run out): leave it to them.
      if (!leased) return { ran: true, outcome: 'queued', added, failed };

      for (const row of pending) {
        const outcome = await this.#row(
          admin,
          job,
          row,
          byNumber.get(row.rowNumber),
          columns.value,
          env.value,
          startAs,
          stagedNames,
        );
        if (outcome.kind === 'added') {
          await this.#write(context, () =>
            deps.importJobs.settleRow(market, job.id, row.rowNumber, {
              state: 'added',
              productId: outcome.productId,
              productCode: outcome.productCode,
            }),
          );
          added += 1;
        } else if (outcome.kind === 'failed') {
          await this.#write(context, () =>
            deps.importJobs.settleRow(market, job.id, row.rowNumber, {
              state: 'failed',
              code: reasonOf(outcome.code),
            }),
          );
          failed += 1;
        } else if (outcome.kind === 'wait') {
          return outcome.seconds <= MAX_WAIT_SECONDS ? wait(outcome.seconds) : stop('rate-limited');
        } else if (outcome.kind === 'transient') {
          const age = deps.clock.now().epochMilliseconds - (job.startedAt?.epochMilliseconds ?? 0);
          return age > GIVE_UP_AFTER_HOURS * 3_600_000 ? stop('unexpected') : wait(RETRY_SECONDS);
        } else {
          return stop(outcome.reason);
        }
      }
    }
  }

  /**
   * The photos of one row (photo studio phase 3h): each listed name with a staged picture goes through
   * `platform-product.upload-image` (the studio queue at the import's lower priority). A product that
   * already holds photos (a retry after a crash) keeps them: nothing is uploaded twice. A picture
   * that cannot be used is left out and the product is still imported; a store that cannot answer
   * makes the row wait, as every other call of the run.
   */
  async #photos(
    admin: AdminJobContext,
    job: ImportJob,
    productId: string,
    names: readonly string[],
  ): Promise<
    | { readonly kind: 'ids'; readonly ids: string[] }
    | { readonly kind: 'outcome'; readonly outcome: RowOutcome }
  > {
    if (names.length === 0) return { kind: 'ids', ids: [] };
    const { deps } = this;
    const held = await deps.imageList.execute(admin, { productId });
    if (!held.ok) return { kind: 'outcome', outcome: failureOf(held.error.code, held.error) };
    if (held.value.length > 0) {
      return { kind: 'ids', ids: held.value.map((image) => image.imageId) };
    }
    const ids: string[] = [];
    for (const name of names) {
      let bytes: Buffer | null;
      try {
        bytes = await deps.photoStore.get(admin.market, job.id, name);
      } catch {
        return { kind: 'outcome', outcome: { kind: 'transient' } };
      }
      if (bytes === null) continue;
      const uploaded = await deps.imageUpload.execute(admin, {
        productId,
        data: bytes.toString('base64'),
      });
      if (uploaded.ok) {
        ids.push(uploaded.value.imageId);
        continue;
      }
      const code = uploaded.error.code;
      if (code === 'image.limit-reached') break;
      if (code.startsWith('file.')) continue;
      return { kind: 'outcome', outcome: failureOf(code, uploaded.error) };
    }
    return { kind: 'ids', ids };
  }

  /** One row: check again, create, save the draft, submit, and for Inactive pause. */
  async #row(
    admin: AdminJobContext,
    job: ImportJob,
    row: ImportRowRecord,
    parsed: ParsedRow | undefined,
    columns: MappedColumns,
    env: CheckEnvironment,
    startAs: 'inactive' | 'active',
    stagedNames: ReadonlySet<string>,
  ): Promise<RowOutcome> {
    const { deps } = this;
    const { market } = admin;
    if (parsed === undefined) return { kind: 'failed', code: 'row.changed' };
    const checked = checkRow(parsed, columns.map, env, columns.attributes);
    if (checked.plan === null) return { kind: 'failed', code: 'row.changed' };

    let productId = row.productId;
    let productCode = row.productCode;
    let variantIds: Id<'Variant'>[];
    let published = false;
    if (productId === null) {
      const created = await deps.platformCreate.execute(admin, { typeCode: checked.plan.typeCode });
      if (!created.ok) return failureOf(created.error.code, created.error);
      productId = created.value.productId;
      productCode = created.value.productCode;
      variantIds = [...created.value.variantIds];
      // Remembered at once: a retry of this row never creates a second product.
      const recorded = { productId, productCode };
      await this.#write(admin, () =>
        deps.importJobs.recordProduct(market, job.id, row.rowNumber, recorded),
      );
    } else {
      // A retry of a row whose product exists: read what it is now.
      const found = await deps.unitOfWork.run(
        market,
        async () => ok(await deps.products.findById(market, productId as Id<'Product'>)),
        { readOnly: true },
      );
      if (!found.ok || found.value === null) return { kind: 'transient' };
      variantIds = found.value.liveVariants.map((variant) => variant.id);
      published = found.value.state.status === 'published';
    }

    if (!published) {
      // Net quantity (core group phase 2) belongs to the product's one variant, whose id is known
      // only now; an empty cell leaves the draft without a `variants` entry, as before.
      const variantId = variantIds[0];
      const { netQuantity } = checked.plan;
      // The photos the row lists that the admin added (photo step): through the ordinary upload,
      // so the product is published once with its photos.
      const photos = await this.#photos(
        admin,
        job,
        productId,
        (checked.summary.images ?? []).filter((name) => stagedNames.has(name)),
      );
      if (photos.kind !== 'ids') return photos.outcome;
      const withPhotos = { ...checked.plan.content, imageIds: photos.ids };
      const content =
        netQuantity === null || variantId === undefined
          ? withPhotos
          : { ...withPhotos, variants: [{ variantId, netQuantity: { ...netQuantity } }] };
      const saved = await deps.rowSave.execute(admin, { productId, content, variantIds });
      if (!saved.ok) return failureOf(saved.error.code, saved.error);
      if (saved.value.refusedFields.length > 0) {
        return saved.value.refusedFields.some(
          (field) => field.code === 'claim-text.check-unavailable',
        )
          ? { kind: 'transient' }
          : {
              kind: 'failed',
              code: saved.value.refusedFields.some((field) => field.code === 'text.blocked-term')
                ? 'text.blocked-term'
                : 'claim-text.found',
            };
      }
      const submitted = await deps.rowSubmit.execute(admin, { productId, startAs });
      if (!submitted.ok) {
        if (submitted.error.code === 'claim-text.refused') {
          return { kind: 'failed', code: 'claim-text.found' };
        }
        // The pause of an Inactive start is part of the publish: a refusal of it rolled both back.
        return submitted.error.code === 'product.not-published' ||
          submitted.error.code === 'product.already-paused'
          ? { kind: 'stop', reason: 'pause-failed' }
          : failureOf(submitted.error.code, submitted.error);
      }
      if (!submitted.value.published) return { kind: 'failed', code: 'submit.not-published' };
    }
    return { kind: 'added', productId, productCode: productCode ?? '' };
  }
}

/** Maps a use case's refusal to what the run does about it (the policy both imports share). */
function failureOf(code: string, detail?: unknown): RowOutcome {
  const action = failureActionOf(code, detail);
  switch (action.kind) {
    case 'wait':
      return { kind: 'wait', seconds: action.seconds };
    // The gate refused: the admin lost the permission (or the account) since the start.
    case 'access-lost':
      return { kind: 'stop', reason: 'access-lost' };
    // A store, the matcher or the rate counters could not answer: wait and try the row again.
    case 'transient':
      return { kind: 'transient' };
    case 'failed':
      return { kind: 'failed', code: action.code };
  }
}
