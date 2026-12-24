import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { sliderTextPrefix, sliderTextsOf } from '../../domain/slider-texts';
import { newAlerts, sliderWarnings } from '../../domain/slider-warnings';
import { offerStatesAt } from '../../domain/slider-offers';
import {
  slideOfferKey,
  sliderOffers,
  sliderTargets,
  type SliderDocument,
} from '../../domain/sliders';
import { sliderVersionKey, type SliderRecord } from '../ports/slider.store';
import type { SliderUpkeepDependencies } from '../storefront-dependencies';
import { targetPageFacts } from '../target-facts';
import { withOpenPages } from '../plan-pages';
import { sliderAlert } from './slider-events';
import { linksOf, offerAnswers, ownerFacts, tallPictures } from './slider-flow';

// What runs without an admin for the sliders (slider design v5, section 9, PR 4.2): the words of a
// published slider go to translation, and an hourly check rings the admin panel's bell once for
// each new warning of a slider that buyers see. Both are rule `system` and re-read the sliders as
// they are now, so a late or repeated run converges.

const logger = new Logger('StorefrontSliderUpkeep');

// ---- translation ----------------------------------------------------------------------------

export type SliderTextsFailure =
  | { readonly code: 'access.denied' }
  /** Languages refused the texts (a fault): the delivery is retried. */
  | { readonly code: 'storefront.slider-translation-refused' };

export type SliderTextsOutcome =
  | { readonly code: 'storefront.slider-texts-synced'; readonly texts: number }
  /** An unknown id, a slider never published, or one whose published version cannot be read. */
  | { readonly code: 'storefront.slider-texts-skipped' };

/**
 * The handler `storefront.sync-slider-texts`: reads the slider's current published version (not
 * what the event saw) and makes its words the texts under `page.s-<id>.`. An archived slider's texts
 * become Obsolete. A draft is never sent: translators work on what buyers see.
 */
export async function syncSliderTexts(
  deps: SliderUpkeepDependencies,
  context: CallContext,
  input: { readonly sliderId: unknown },
): Promise<Result<SliderTextsOutcome, SliderTextsFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const { market } = context;
  const parsed =
    typeof input?.sliderId === 'string' ? parseId<'StorefrontSlider'>(input.sliderId) : null;
  if (parsed === null || !parsed.ok) return ok({ code: 'storefront.slider-texts-skipped' });
  const id = parsed.value;
  const read = await deps.unitOfWork.run<SliderDocument | 'archived' | null, never>(
    market,
    async () => {
      const slider = await deps.sliders.find(market, id);
      if (slider === null) return ok('archived');
      if (slider.publishedVersion === null) return ok(null);
      const ref = { sliderId: id, version: slider.publishedVersion };
      const found = await deps.sliders.versions(market, [ref]);
      return ok(found.get(sliderVersionKey(ref))?.document ?? null);
    },
    { readOnly: true },
  );
  if (!read.ok || read.value === null) return ok({ code: 'storefront.slider-texts-skipped' });
  const texts = read.value === 'archived' ? [] : sliderTextsOf(id, read.value);
  const answer = await deps.pageTranslations.sync(context, sliderTextPrefix(id), texts);
  if (!answer.ok) {
    logger.warn({
      msg: 'storefront.slider-translation-refused',
      outcome: answer.code,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'storefront.slider-translation-refused' });
  }
  return ok({ code: 'storefront.slider-texts-synced', texts: texts.length });
}

// ---- the health check -----------------------------------------------------------------------

export interface SliderHealthOutcome {
  /** Published sliders looked at. */
  readonly checked: number;
  /** Alerts recorded for the bell. */
  readonly alerts: number;
}

export type SliderHealthFailure =
  | { readonly code: 'access.denied' }
  /** The sliders or a link owner could not be read: nothing is written, the next run tries again. */
  | { readonly code: 'access.unavailable' };

interface Looked {
  readonly slider: SliderRecord;
  readonly document: SliderDocument;
}

/**
 * The handler of the job `storefront.check-slider-health`: works out every published slider's
 * warnings as the editor does, then, under each changed slider's lock, records one alert per new
 * kind of warning and remembers the warnings that rang. A warning that went away is forgotten, so it
 * rings again if it comes back. A slider whose owners did not answer keeps what it had.
 */
export async function checkSliderHealth(
  deps: SliderUpkeepDependencies,
  context: CallContext,
): Promise<Result<SliderHealthOutcome, SliderHealthFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const { market } = context;
  try {
    const read = await deps.unitOfWork.run(
      market,
      async () => {
        const sliders = (await deps.sliders.list(market)).filter(
          (slider) => slider.publishedVersion !== null,
        );
        const found = await deps.sliders.versions(
          market,
          sliders.map((slider) => ({ sliderId: slider.id, version: slider.publishedVersion! })),
        );
        const looked: Looked[] = sliders.flatMap((slider) => {
          const document = found.get(
            sliderVersionKey({ sliderId: slider.id, version: slider.publishedVersion! }),
          )?.document;
          return document == null ? [] : [{ slider, document }];
        });
        const ids = looked.map(({ slider }) => slider.id);
        const targets = looked.flatMap(({ document }) => sliderTargets(document));
        return ok({
          looked,
          off: await deps.sliders.slidesOff(market, ids),
          shown: await deps.sliders.shownOnPages(market, ids),
          health: await deps.sliders.healthOf(market, ids),
          tall: await tallPictures(
            deps,
            market,
            looked.map(({ document }) => document),
          ),
          pages: await targetPageFacts(deps, market, targets),
          targets,
        });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    const { looked, off, shown, health, tall, targets } = read.value;
    const [pages, owners, answers] = await Promise.all([
      withOpenPages(deps, context, read.value.pages),
      ownerFacts(deps, context, targets),
      offerAnswers(
        deps,
        context,
        looked.map(({ document }) => document),
      ),
    ]);
    const facts = { ...pages, ...owners };
    const now = deps.clock.now();
    const offers = offerStatesAt(answers, now);
    const changes = looked.flatMap(({ slider, document }) => {
      const links = linksOf(document, facts);
      // An owner that did not answer: what rang stays as it was, never a guess either way.
      if ([...links.values()].includes('unknown')) return [];
      if (
        sliderOffers(document).some(
          (ref) => (offers.get(slideOfferKey(ref)) ?? 'unknown') === 'unknown',
        )
      ) {
        return [];
      }
      const warnings = sliderWarnings({
        document,
        paused: slider.pausedAt !== null,
        shown: shown.has(slider.id),
        off: off.get(slider.id) ?? new Set(),
        links,
        offers,
        tall,
        now,
        zone: deps.zones?.zoneOf(context.market.marketId) ?? null,
      });
      const before = health.get(slider.id);
      const rung = new Set(before?.rungKeys ?? []);
      // Buyers do not see a slider no published page shows: it rings nothing (the editor still lists it).
      const { ring, keep } = newAlerts(shown.has(slider.id) ? warnings : [], rung);
      const same = keep.length === rung.size && keep.every((key) => rung.has(key));
      return same && before !== undefined
        ? []
        : [{ id: slider.id, publishedVersion: slider.publishedVersion, ring, keep }];
    });
    let alerts = 0;
    for (const change of changes) {
      const wrote = await deps.unitOfWork.run<number, never>(market, async () => {
        const slider = await deps.sliders.lock(market, change.id);
        // Archived or published again since the read: the next run looks at it afresh.
        if (slider === null || slider.publishedVersion !== change.publishedVersion) return ok(0);
        const count =
          (await deps.sliders.healthOf(market, [slider.id])).get(slider.id)?.alertCount ?? 0;
        const events = change.ring.map((alert, index) =>
          sliderAlert(market, slider.id, alert, count + index + 1, now),
        );
        if (events.length > 0) await deps.outbox.append(context, events);
        await deps.sliders.saveHealth(market, slider.id, {
          rungKeys: change.keep,
          alertCount: count + events.length,
          checkedAt: now,
        });
        return ok(events.length);
      });
      if (wrote.ok) alerts += wrote.value;
    }
    return ok({ checked: looked.length, alerts });
  } catch (error) {
    logger.error({
      msg: 'storefront.slider-health.failed',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
}
