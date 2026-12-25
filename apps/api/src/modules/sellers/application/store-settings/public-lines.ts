import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ContentFilter } from '../../../../platform/content-filter/content-filter';
import type { HoursProblem } from '../../domain/store-hours';
import type { SellersUnavailable } from '../draft/draft-support';
import type { StoreProfileLocalesPolicy } from '../ports/store-profile-locales';
import type { StoreTextClaimCheck } from '../ports/store-text-claim-check';

export interface PublicLineDependencies {
  readonly claimCheck: StoreTextClaimCheck;
  readonly contentFilter: ContentFilter;
  readonly localesPolicy: StoreProfileLocalesPolicy;
}

/**
 * The short public texts of a store (the name of a special day, the message of a closing) that hold
 * a certification claim or a blocked term, by path. The claim check opens a unit of its own, so
 * the caller holds none; unavailable refuses the save.
 */
export async function publicLineProblems(
  deps: PublicLineDependencies,
  context: CallContext,
  lines: readonly { readonly path: string; readonly text: string }[],
): Promise<Result<readonly HoursProblem[], SellersUnavailable>> {
  if (lines.length === 0) return ok([]);
  const locale = deps.localesPolicy.locales(context.market).defaultLocale;
  const flags = await deps.claimCheck.flagged(
    context,
    lines.map(({ text }) => ({ locale, text })),
  );
  if (!flags.ok) return err({ code: 'sellers.unavailable' });
  const blocked = deps.contentFilter.problems(
    context.market,
    Object.fromEntries(lines.map(({ path, text }) => [path, text])),
  );
  return ok([
    ...lines.flatMap(({ path }, i) =>
      flags.value[i] === true ? [{ path, code: 'claim-term' }] : [],
    ),
    ...blocked.map(({ path, code }) => ({ path, code })),
  ]);
}
