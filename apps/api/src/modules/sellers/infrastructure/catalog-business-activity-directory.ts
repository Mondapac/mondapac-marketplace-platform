import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { CatalogActivitiesFacade } from '../../catalog';
import type {
  ActivityLabel,
  ActivityReviewChecklist,
  BusinessActivityChecklists,
  BusinessActivityDirectory,
  BusinessActivityDirectoryUnavailable,
  BusinessActivityLabels,
} from '../application/ports/business-activity-directory';

const UNAVAILABLE = err({ code: 'business-activity-directory.unavailable' } as const);

/**
 * {@link BusinessActivityDirectory} over catalog's `activeBusinessActivityIds`. Any refusal or
 * fault is unavailable, never an empty set read as "none is active" by a caller that would then
 * accept. Bound by `SellerStoreProfileModule`; the facade opens a read-only unit of its own.
 */
export class CatalogBusinessActivityDirectory
  implements BusinessActivityDirectory, BusinessActivityLabels, BusinessActivityChecklists
{
  constructor(private readonly catalog: CatalogActivitiesFacade) {}

  async activeIds(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<Result<ReadonlySet<Id<'BusinessActivity'>>, BusinessActivityDirectoryUnavailable>> {
    try {
      const answer = await this.catalog.activeBusinessActivityIds(context, activityIds);
      return answer.ok ? ok(answer.value) : UNAVAILABLE;
    } catch {
      return UNAVAILABLE;
    }
  }

  async labelsOf(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<
    Result<ReadonlyMap<Id<'BusinessActivity'>, ActivityLabel>, BusinessActivityDirectoryUnavailable>
  > {
    try {
      const answer = await this.catalog.businessActivityLabels(context, activityIds);
      return answer.ok ? ok(answer.value) : UNAVAILABLE;
    } catch {
      return UNAVAILABLE;
    }
  }

  async checklistsOf(
    context: CallContext,
    activityIds: readonly Id<'BusinessActivity'>[],
  ): Promise<
    Result<
      ReadonlyMap<Id<'BusinessActivity'>, ActivityReviewChecklist>,
      BusinessActivityDirectoryUnavailable
    >
  > {
    try {
      const answer = await this.catalog.businessActivityReviewChecklists(context, activityIds);
      return answer.ok ? ok(answer.value) : UNAVAILABLE;
    } catch {
      return UNAVAILABLE;
    }
  }
}
