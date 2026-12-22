import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ShowcaseHealthReport } from '../contracts/storefront.facade';
import {
  SHOWCASE_HIDDEN_REASONS,
  SHOWCASE_SHOWN,
  type ShowcaseHealthRow,
} from './ports/showcase.repository';
import { MAX_SHOWCASES_LISTED } from './showcase-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

/** The most items a showcase shows (products 24; categories 16). */
const MAX_ITEMS = 24;

export type RecordShowcaseHealthFailure = {
  readonly code: 'validation.failed';
  readonly fields: readonly { readonly path: string; readonly code: string }[];
};

/**
 * Replaces the Market's health rows with the reports of search's 15-minute job, in one unit. A
 * report is kept only while it names the showcase's current live version and state counter (a
 * publish, pause or resume during the run makes it stale, and the next run writes it again); a
 * showcase that is no longer reported loses its row. Malformed input is refused whole.
 */
export async function recordShowcaseHealth(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly reports: readonly ShowcaseHealthReport[] },
): Promise<Result<{ readonly recorded: number }, RecordShowcaseHealthFailure>> {
  const reports: unknown = input?.reports;
  if (!Array.isArray(reports)) {
    return err({ code: 'validation.failed', fields: [{ path: 'reports', code: 'type' }] });
  }
  if (reports.length > MAX_SHOWCASES_LISTED) {
    return err({ code: 'validation.failed', fields: [{ path: 'reports', code: 'count' }] });
  }
  const checkedAt = deps.clock.now();
  const rows: ShowcaseHealthRow[] = [];
  const seen = new Set<string>();
  for (const [index, report] of (reports as unknown[]).entries()) {
    const row = rowOf(report, checkedAt);
    if (row === null || seen.has(row.showcaseId)) {
      return err({
        code: 'validation.failed',
        fields: [{ path: `reports.${index}`, code: 'value' }],
      });
    }
    seen.add(row.showcaseId);
    rows.push(row);
  }
  return deps.unitOfWork.run<{ readonly recorded: number }, RecordShowcaseHealthFailure>(
    context.market,
    async () => {
      const current = new Map(
        (
          await deps.showcases.findShowcases(
            context.market,
            rows.map((row) => row.showcaseId),
          )
        ).map((showcase) => [showcase.id, showcase] as const),
      );
      const fresh = rows.filter((row) => {
        const showcase = current.get(row.showcaseId);
        return (
          showcase !== undefined &&
          showcase.liveVersionId === row.versionId &&
          showcase.stateCounter === row.stateCounter
        );
      });
      await deps.showcases.replaceHealth(context.market, fresh);
      return ok({ recorded: fresh.length });
    },
  );
}

function rowOf(
  value: unknown,
  checkedAt: ShowcaseHealthRow['checkedAt'],
): ShowcaseHealthRow | null {
  if (typeof value !== 'object' || value === null) return null;
  const report = value as Record<string, unknown>;
  const showcaseId =
    typeof report['showcaseId'] === 'string'
      ? parseId<'StorefrontShowcase'>(report['showcaseId'])
      : null;
  const versionId =
    typeof report['versionId'] === 'string'
      ? parseId<'StorefrontShowcaseVersion'>(report['versionId'])
      : null;
  const { stateCounter, shown, reason, itemCount } = report;
  if (showcaseId === null || !showcaseId.ok || versionId === null || !versionId.ok) return null;
  if (!Number.isSafeInteger(stateCounter) || (stateCounter as number) < 0) return null;
  if (!(SHOWCASE_SHOWN as readonly unknown[]).includes(shown)) return null;
  const hidden = shown === 'hidden';
  if (
    hidden ? !(SHOWCASE_HIDDEN_REASONS as readonly unknown[]).includes(reason) : reason !== null
  ) {
    return null;
  }
  if (
    !Number.isSafeInteger(itemCount) ||
    (itemCount as number) < 0 ||
    (itemCount as number) > MAX_ITEMS
  ) {
    return null;
  }
  return {
    showcaseId: showcaseId.value,
    versionId: versionId.value,
    stateCounter: stateCounter as number,
    shown: shown as ShowcaseHealthRow['shown'],
    reason: (reason ?? null) as ShowcaseHealthRow['reason'],
    itemCount: itemCount as number,
    checkedAt,
  };
}
