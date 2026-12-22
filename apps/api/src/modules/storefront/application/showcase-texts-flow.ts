import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { showcaseTextPrefix, showcaseTextsOf } from '../domain/showcase-texts';
import { readConfig } from '../domain/showcases';
import type { StorefrontDependencies } from './storefront-dependencies';

// The translation of a showcase's own words (showcases phase 2, design v5 section 5). A showcase
// that was never published is translated from its draft, so translators can start before the
// first publish; once published, from its live version only, so a draft's new title never reaches
// translators (or changes a Reviewed translation) before it is published. An archived showcase's
// texts become Obsolete. Buyers read only Reviewed translations (search's `GET search/showcases`).

const logger = new Logger('StorefrontShowcaseTexts');

export type ShowcaseTextsFailure =
  | { readonly code: 'access.denied' }
  /** Languages refused the texts (a fault): the delivery is retried. */
  | { readonly code: 'storefront.showcase-translation-refused' };

export type ShowcaseTextsOutcome =
  | { readonly code: 'storefront.showcase-texts-synced'; readonly texts: number }
  /** Unknown showcase or one whose settings cannot be read: nothing to translate. */
  | { readonly code: 'storefront.showcase-texts-skipped' };

/**
 * The handler `storefront.sync-showcase-texts`: reads the showcase as it is now (not as the event
 * saw it, so a late or repeated delivery converges) and makes its own title, subtitle and fallback
 * title the texts under `showcase.<id>.`. Rule `system`.
 */
export async function syncShowcaseTexts(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly showcaseId: unknown },
): Promise<Result<ShowcaseTextsOutcome, ShowcaseTextsFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const parsed =
    typeof input?.showcaseId === 'string' ? parseId<'StorefrontShowcase'>(input.showcaseId) : null;
  if (parsed === null || !parsed.ok) return ok({ code: 'storefront.showcase-texts-skipped' });
  const showcaseId = parsed.value;
  const read = await deps.unitOfWork.run<{ key: string; english: string }[] | null, never>(
    context.market,
    async () => {
      const showcase = await deps.showcases.findShowcase(context.market, showcaseId);
      if (showcase === null) return ok(null);
      if (showcase.state === 'archived') return ok([]);
      const versionId = showcase.liveVersionId ?? showcase.draftVersionId;
      if (versionId === null) return ok([]);
      const version = await deps.showcases.findVersion(context.market, showcase.id, versionId);
      const config = version === null ? null : readConfig(showcase.content, version.config);
      return ok(config === null ? null : showcaseTextsOf(showcase.id, config));
    },
    { readOnly: true },
  );
  if (!read.ok || read.value === null) return ok({ code: 'storefront.showcase-texts-skipped' });
  const texts = read.value;
  const answer = await deps.pageTranslations.sync(context, showcaseTextPrefix(showcaseId), texts);
  if (!answer.ok) {
    logger.warn({
      msg: 'storefront.showcase-translation-refused',
      outcome: answer.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'storefront.showcase-translation-refused' });
  }
  return ok({ code: 'storefront.showcase-texts-synced', texts: texts.length });
}
