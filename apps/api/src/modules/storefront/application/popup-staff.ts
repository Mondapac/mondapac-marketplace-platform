import type { CallContext } from '@mondapac/shared-kernel';
import type { PopupActorView, PopupDetailView } from './popup-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

/**
 * Names the admins behind a popup's versions and its submission (identity's change-actors rule),
 * outside any unit of ours. When identity does not answer they stay unnamed.
 */
export async function withStaff(
  deps: Pick<StorefrontDependencies, 'actors'>,
  context: CallContext,
  detail: PopupDetailView,
): Promise<PopupDetailView> {
  const { submittedBy, versions } = detail;
  const ids = new Set(versions.map((version) => version.createdBy.accountId));
  if (submittedBy !== null) ids.add(submittedBy.accountId);
  if (deps.actors === undefined || ids.size === 0) return detail;
  let labels: Awaited<ReturnType<NonNullable<typeof deps.actors>['labelsOf']>>;
  try {
    labels = await deps.actors.labelsOf(context, [...ids]);
  } catch {
    return detail;
  }
  const named = (actor: PopupActorView): PopupActorView => {
    const label = labels.get(actor.accountId);
    return { ...actor, displayName: label?.kind === 'member' ? label.displayName : null };
  };
  return {
    ...detail,
    submittedBy: submittedBy === null ? null : named(submittedBy),
    versions: versions.map((version) => ({ ...version, createdBy: named(version.createdBy) })),
  };
}
