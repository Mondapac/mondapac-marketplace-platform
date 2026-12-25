import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ObjectStore } from '../../../../platform/storage/object-store';
import { SELLERS_STORE_PROFILE_EDIT } from '../../contracts/permissions';
import { StoreImageChanged } from '../../domain/audit';
import { STORE_IMAGE_LIMITS } from '../../domain/rate-limits';
import { isStoreImageKind, type StoreImageKind } from '../../domain/store-image';
import { logDraftOutcome, reserveRateLimits, sellerActorOf } from '../draft/draft-support';
import {
  draftingStandingOf,
  waitingForApproval,
  type DraftingEligibilityDependencies,
  type DraftingStanding,
} from '../drafting/drafting-eligibility';
import type { RateCounterKeys } from '../ports/rate-counter-keys';
import type { RateCounterRepository } from '../ports/rate-counter.repository';
import type { StoreImageProcessor, StoreImageRefusalCode } from '../ports/store-image-processor';
import { decodeImageData, stageStoreImage } from '../store-profile/stage-store-image';
import {
  loadStoreProfileView,
  mayUseStoreProfile,
  storeProfileLogger,
  type StoreProfileReadDependencies,
  type StoreProfileView,
  type StoreProfileWriteFailure,
} from '../store-profile/store-profile';
import { removeObjects } from '../store-profile/store-image-objects';

export interface StoreImageSaveInput {
  readonly kind?: unknown;
  /** The picture as standard base64 text; the type comes from the decoded content. */
  readonly data?: unknown;
}

export type StoreImageSaveFailure =
  | StoreProfileWriteFailure
  | { readonly code: Exclude<StoreImageRefusalCode, 'file.busy'> }
  | { readonly code: 'access.unavailable'; readonly retryAfterSeconds: number };

export interface StoreImageSaveDependencies
  extends StoreProfileReadDependencies, DraftingEligibilityDependencies {
  readonly imageProcessor: StoreImageProcessor;
  readonly objectStore: ObjectStore;
  readonly audit: AuditWriter;
  readonly counters: RateCounterRepository;
  readonly counterKeys: RateCounterKeys;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/**
 * `store-image.save` (sellers design 3.7, 6.2 `my-store-profile.save`; slice 12 part 2): sets or
 * replaces the logo or the banner. The picture is decoded and written again as two metadata-free
 * JPEG renditions; the raw upload is never stored. Rule `permissions [sellers.store-profile.edit]`,
 * for an approved seller, or one that waits with an application it sent (the drafting contract,
 * ADR-0071 decision 2): the logo only, never the banner. In order: the seller is
 * `ActorContext.sellerId`; the contract is asked; the picture limit
 * is reserved (the picture limits `STORE_IMAGE_LIMITS` of 10 a minute and 100 a day per account,
 * not the About text's, and a refusal such as `file.busy` does not give the save back: it still
 * spends one); the kind and the base64 text are checked (at most 4 MiB of bytes); the seller's
 * file is checked again before any decoding; the picture is processed (type by content, a
 * bounded pixel count, no animation, orientation applied; `file.too-small`, `file.too-large`,
 * `file.too-many-pixels`, `file.unsupported-type`, `file.unreadable`); the renditions are written
 * to the object store under keys the code builds; one read-write unit makes the new image the
 * current one of its kind (deleting the old row) and records `sellers.store-image.changed`; the old
 * objects are deleted after the commit. Any failure removes the objects written.
 */
export class StoreImageSave extends UseCase<
  StoreImageSaveInput,
  StoreProfileView,
  StoreImageSaveFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.store-image-save',
    rule: { kind: 'permissions', allOf: [SELLERS_STORE_PROFILE_EDIT.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: StoreImageSaveDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StoreImageSaveInput,
  ): Promise<Result<StoreProfileView, StoreImageSaveFailure>> {
    const result = await this.save(context, input ?? {});
    logDraftOutcome(
      'store-image-save',
      context,
      sellerActorOf(context)?.sellerId ?? null,
      result.ok ? 'saved' : result.error.code,
    );
    return result;
  }

  private async save(
    context: CallContext,
    input: StoreImageSaveInput,
  ): Promise<Result<StoreProfileView, StoreImageSaveFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const { market } = context;
    const { deps } = this;
    const fail = (path: string, code: string): Result<never, StoreImageSaveFailure> =>
      err({ code: 'validation.failed', fields: [{ path, code }] });

    const allowed = await draftingStandingOf(deps, context, owner.sellerId);
    if (!allowed.ok) return allowed;
    const standing = allowed.value;

    const reserved = await reserveRateLimits(deps, context, STORE_IMAGE_LIMITS, owner.accountId);
    if (!reserved.ok) return reserved;

    const kind = input.kind;
    if (!isStoreImageKind(kind)) return fail('kind', 'format');
    // Only the logo is open before approval (ADR-0071 decision 2, point 2).
    if (standing === 'drafting' && kind !== 'logo') return err(waitingForApproval);
    const decoded = decodeImageData(input.data, 'data');
    if (!decoded.ok) return decoded;
    const bytes = decoded.value;

    const ready = await this.ready(context, owner.sellerId, standing);
    if (!ready.ok) return ready;

    const staged = await stageStoreImage(deps, owner.sellerId, kind, bytes);
    if (!staged.ok) return staged;
    const { imageId, renditions, width, height, objectKeys: stored } = staged.value;
    let outcome: Result<readonly string[], StoreImageSaveFailure>;
    try {
      outcome = await deps.unitOfWork.run<readonly string[], StoreImageSaveFailure>(
        market,
        async () => {
          const settings = await deps.storeProfiles.find(market, owner.sellerId);
          if (settings === null) return err({ code: 'file.not-found' });
          if (!mayUseStoreProfile(settings, standing)) return err({ code: 'access.denied' });
          const replaced = await deps.storeImages.replace(market, owner.sellerId, {
            id: imageId,
            kind,
            uploaderAccountId: owner.accountId,
            width,
            height,
            uploadedBytes: bytes.length,
            createdAt: deps.clock.now(),
            renditions,
          });
          await deps.audit.record(
            context,
            StoreImageChanged.entry(owner.sellerId, {
              before: { imageId: replaced.replacedId },
              after: { kind, imageId },
            }),
          );
          return ok(replaced.objectKeys);
        },
      );
    } catch (error) {
      storeProfileLogger.error({
        msg: 'sellers.store-image-save.failed',
        error: error instanceof Error ? error.name : 'unknown',
        sellerId: owner.sellerId,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      await removeObjects(deps.objectStore, stored);
      return err({ code: 'sellers.unavailable' });
    }
    if (!outcome.ok) {
      await removeObjects(deps.objectStore, stored);
      return outcome;
    }
    // The old objects go after the commit; a failed delete leaves an unreachable object only.
    await removeObjects(deps.objectStore, outcome.value);
    return loadStoreProfileView(deps, context, owner, standing);
  }

  /** The page is open to the seller, read before any decoding (a refusal costs no CPU). */
  private async ready(
    context: CallContext,
    sellerId: Parameters<StoreProfileReadDependencies['storeProfiles']['find']>[1],
    standing: DraftingStanding,
  ): Promise<Result<true, StoreImageSaveFailure>> {
    const { market } = context;
    try {
      const read = await this.deps.unitOfWork.run<true, StoreImageSaveFailure>(
        market,
        async () => {
          const settings = await this.deps.storeProfiles.find(market, sellerId);
          if (settings === null) return err({ code: 'file.not-found' });
          return mayUseStoreProfile(settings, standing) ? ok(true) : err({ code: 'access.denied' });
        },
        { readOnly: true },
      );
      return read;
    } catch {
      return err({ code: 'sellers.unavailable' });
    }
  }
}

export type { StoreImageKind };
