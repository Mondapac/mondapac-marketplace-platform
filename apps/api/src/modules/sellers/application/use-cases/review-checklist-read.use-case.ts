import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_SELLER_FILE_REVIEW } from '../../contracts/permissions';
import type { ChecklistTick } from '../../domain/review-check';
import {
  allActivityIds,
  sameAssignment,
  type StoredActivityAssignment,
} from '../../domain/seller-business-activities';
import type { AccessUnavailable } from '../draft/draft-support';
import type { FileNotFound } from '../draft/draft-view';
import type { BusinessActivityChecklists } from '../ports/business-activity-directory';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { ReviewCheckRepository } from '../ports/review-check.repository';
import type { SellerActivityRequestRepository } from '../ports/seller-activity-request.repository';
import type { SellerBusinessActivityRepository } from '../ports/seller-business-activity.repository';
import type { SellerFileRepository } from '../ports/seller-file.repository';

export interface ReviewChecklistReadInput {
  readonly sellerId?: unknown;
  /** The revision the reviewer reads; its ticks are returned. Left out: no ticks. */
  readonly revisionId?: unknown;
}

/** One item of the checklist, with its tick on the revision (null when not ticked). */
export interface ReviewChecklistItemView {
  readonly id: string;
  readonly text: string;
  readonly ticked: { readonly byAccountId: string; readonly at: string } | null;
}

/** The checklist of one activity the seller carries or asked for, main first, then the extras in order. */
export interface ReviewChecklistActivityView {
  readonly activityId: string;
  readonly code: string | null;
  /** The default-locale name; null when catalog no longer knows the activity. */
  readonly name: string | null;
  readonly active: boolean;
  readonly main: boolean;
  readonly items: readonly ReviewChecklistItemView[];
}

export interface ReviewChecklistView {
  /**
   * Whose activities these are: the set the seller carries (`assigned`), else the set it asked for
   * (`requested`, which an approval that names it assigns), else `none`.
   */
  readonly source: 'assigned' | 'requested' | 'none';
  /**
   * The seller carries a set and asked for another one: an approval keeps the carried set, so the
   * reviewer must see it first.
   */
  readonly requestDiffers: boolean;
  readonly activities: readonly ReviewChecklistActivityView[];
  /** How many items an approval must name (every item of every activity). */
  readonly required: number;
}

export type ReviewChecklistReadFailure =
  | FileNotFound
  | AccessUnavailable
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    };

export interface ReviewChecklistReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly files: SellerFileRepository;
  readonly revisions: BusinessFileRevisionRepository;
  readonly reviewChecks: ReviewCheckRepository;
  readonly businessActivities: SellerBusinessActivityRepository;
  readonly activityRequests: SellerActivityRequestRepository;
  readonly activityChecklists: BusinessActivityChecklists;
}

/**
 * `review.checklist-read` (business activities v2, phase 5; ADR-0040 decision 4): the review
 * checklist a reviewer ticks to approve this seller, by activity the seller carries (main first;
 * when it carries none, the activities it asked for, which the approval assigns),
 * and, for the named revision, which items were ticked, by whom and when. Rule
 * `permissions [sellers.seller-file.review]`. One read-only unit for the seller's side, then
 * catalog's checklists (its own unit); catalog unavailable is `access.unavailable`. An unknown
 * seller, or one of another Market, is `file.not-found`; a revision of another seller has no
 * ticks.
 */
export class ReviewChecklistRead extends UseCase<
  ReviewChecklistReadInput,
  ReviewChecklistView,
  ReviewChecklistReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.review-checklist-read',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_FILE_REVIEW.key] },
  };

  readonly #logger = new Logger('ReviewChecklistRead');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewChecklistReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReviewChecklistReadInput,
  ): Promise<Result<ReviewChecklistView, ReviewChecklistReadFailure>> {
    const result = await this.#read(context, input ?? {});
    this.#logger.log({
      msg: 'sellers.review-checklist-read',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #read(
    context: CallContext,
    input: ReviewChecklistReadInput,
  ): Promise<Result<ReviewChecklistView, ReviewChecklistReadFailure>> {
    const seller = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    if (seller === null || !seller.ok) return err({ code: 'file.not-found' });
    const sellerId = seller.value;
    let revisionId: Id<'BusinessFileRevision'> | null = null;
    if (input.revisionId !== undefined && input.revisionId !== null && input.revisionId !== '') {
      const parsed =
        typeof input.revisionId === 'string'
          ? parseId<'BusinessFileRevision'>(input.revisionId)
          : null;
      if (parsed === null || !parsed.ok) {
        return err({
          code: 'validation.failed',
          fields: [{ path: 'revisionId', code: 'format' }],
        });
      }
      revisionId = parsed.value;
    }
    const { market } = context;
    const { files, businessActivities, activityRequests, reviewChecks } = this.deps;
    const side = await this.deps.unitOfWork.run<
      {
        set: StoredActivityAssignment | null;
        source: 'assigned' | 'requested';
        requestDiffers: boolean;
        ticks: readonly ChecklistTick[];
      },
      FileNotFound
    >(
      market,
      async () => {
        if ((await files.findById(market, sellerId)) === null) {
          return err({ code: 'file.not-found' } as const);
        }
        const carried = (await businessActivities.find(market, [sellerId])).get(sellerId) ?? null;
        const assigned = carried !== null && carried.mainActivityId !== null;
        const asked = await activityRequests.find(market, sellerId);
        const ticks =
          revisionId === null
            ? []
            : await reviewChecks.findChecklistTicks(market, sellerId, revisionId);
        return ok({
          set: assigned ? carried : asked,
          source: assigned ? 'assigned' : 'requested',
          requestDiffers: assigned && asked !== null && !sameAssignment(asked, carried),
          ticks,
        });
      },
      { readOnly: true },
    );
    if (!side.ok) return side;
    const { set, source, requestDiffers, ticks } = side.value;
    if (set === null) {
      return ok({ source: 'none', requestDiffers: false, activities: [], required: 0 });
    }
    const activityIds = allActivityIds(set);
    const lists = await this.deps.activityChecklists.checklistsOf(context, activityIds);
    if (!lists.ok) return err({ code: 'access.unavailable' });
    const tickOf = new Map(ticks.map((tick) => [tick.itemId.toLowerCase(), tick]));
    const activities = activityIds.map((activityId): ReviewChecklistActivityView => {
      const list = lists.value.get(activityId);
      return {
        activityId,
        code: list?.code ?? null,
        name: list?.name ?? null,
        active: list?.active ?? false,
        main: activityId === set.mainActivityId,
        items: (list?.items ?? []).map((item) => {
          const tick = tickOf.get(item.id.toLowerCase());
          return {
            id: item.id,
            text: item.text,
            ticked:
              tick === undefined
                ? null
                : { byAccountId: tick.recordedByAccountId, at: tick.recordedAt.toString() },
          };
        }),
      };
    });
    return ok({
      source,
      requestDiffers,
      activities,
      required: activities.reduce((sum, activity) => sum + activity.items.length, 0),
    });
  }
}
