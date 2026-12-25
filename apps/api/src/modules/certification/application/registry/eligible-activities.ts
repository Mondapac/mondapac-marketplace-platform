import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { limitsOf, type LimitProblem } from '../../domain/type-limits';
import type { TypeRevisionContent } from '../../domain/type-revision';
import { registryFailure, type RegistryDependencies } from './registry.shared';

/**
 * The activities `content` adds to the published revision's list must be active ones of the Market
 * (build brief 1.1b). One the list already had stays, also after catalog retired it: nobody holds a
 * retired activity, and refusing it would block every later save of the type. Asked outside any
 * unit; a catalog that cannot answer refuses the save, never "exists".
 */
export async function checkAddedActivities(
  deps: Pick<RegistryDependencies, 'catalog'>,
  context: CallContext,
  content: TypeRevisionContent,
  published: TypeRevisionContent | null,
): Promise<
  Result<
    true,
    | { readonly code: 'type.revision-invalid'; readonly issues: readonly LimitProblem[] }
    | { readonly code: 'access.unavailable' }
  >
> {
  const listed = limitsOf(content).eligibleActivityIds;
  const had = new Set(published === null ? [] : limitsOf(published).eligibleActivityIds);
  const added = listed.filter((id) => !had.has(id));
  if (added.length === 0) return ok(true);
  let active;
  try {
    active = await deps.catalog.activeBusinessActivities(context.market, added);
  } catch (error) {
    registryFailure(context, 'certification.type-eligible-activities', error);
    return err({ code: 'access.unavailable' });
  }
  const issues = listed.flatMap((id, activity): LimitProblem[] =>
    had.has(id) || active.has(id) ? [] : [{ code: 'type.eligible-activity-unknown', activity }],
  );
  return issues.length === 0 ? ok(true) : err({ code: 'type.revision-invalid', issues });
}
