import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';
import { SCHEDULE_ALERTS } from './page-schedule';
import { SLIDER_ALERTS } from './slider-warnings';

/**
 * An admin changed the Market's search-engine indexing switch (SEO admin plan, decision 6). Carries
 * the new version of the SEO settings and nothing else: the Market is on the envelope, there is no
 * actor (events carry none, ADR-0018 decision 4) and no value. No longer recorded: version 2
 * below replaced it in SEO settings phase 3.
 */
export const StorefrontSeoIndexingChangedEvent = defineEvent({
  type: 'storefront.seo-indexing-changed.v1',
  aggregateType: 'seo-settings',
  payload: { version: eventField.integer() },
});

/**
 * Version 2 of {@link StorefrontSeoIndexingChangedEvent} (SEO settings phase 3): the same change,
 * with the switch's new value, so the senior admins' mail says whether it was turned on or off
 * without reading the settings again. Only this version is recorded from phase 3; v1 stays
 * registered so a v1 row written before still decodes, and nothing subscribes to it.
 */
export const StorefrontSeoIndexingChangedV2Event = defineEvent({
  type: 'storefront.seo-indexing-changed.v2',
  aggregateType: 'seo-settings',
  payload: {
    version: eventField.integer(),
    indexing: eventField.enumOf(['on', 'off'] as const),
  },
});

/**
 * A platform admin published a version of a page with translatable texts: an information page
 * (help, about, the legal pages; the `system.info` template), the home page or a landing page
 * (page editor PR 5.1; the type name is kept for the events already stored). The aggregate is the page; its version is the published version number.
 * No text: storefront's own subscriber re-reads the page's current published version and hands its
 * words to translation (footer pages phase 0, PR 3), so a late or repeated delivery converges.
 */
export const StorefrontInfoPagePublishedEvent = defineEvent({
  type: 'storefront.info-page-published.v1',
  aggregateType: 'page',
  payload: { versionNo: eventField.integer() },
});

/**
 * A platform admin published a version of the footer (footer management phase 1). The aggregate
 * is the Market's footer; its version is the published version number. No text: storefront's own
 * subscriber re-reads the published footer and hands its words to translation, so a late or
 * repeated delivery converges.
 */
export const StorefrontFooterPublishedEvent = defineEvent({
  type: 'storefront.footer-published.v1',
  aggregateType: 'footer',
  payload: { version: eventField.integer() },
});

/**
 * The words of a showcase that translators work on may have changed (showcases phase 2, design v5
 * section 5): a never-published showcase was created, saved or copied, a draft was published, or
 * the showcase was archived. The aggregate is the showcase; its version is the showcase row's
 * version at the change. No text: storefront's own subscriber re-reads the showcase (its live
 * version once published, else its draft) and hands its own title, subtitle and fallback title to
 * translation, so a late or repeated delivery converges.
 */
export const StorefrontShowcaseTextsChangedEvent = defineEvent({
  type: 'storefront.showcase-texts-changed.v1',
  aggregateType: 'showcase',
  payload: {},
});

/**
 * The words of a mega menu that translators work on may have changed (mega menu PR 1.3): a version
 * was published, or the menu was archived. The aggregate is the menu; its version is the published
 * version number, or the one after the newest for an archive. No text: storefront's own subscriber
 * re-reads the menu's current published version and hands its words to translation, so a late or
 * repeated delivery converges.
 */
export const StorefrontMegaMenuTextsChangedEvent = defineEvent({
  type: 'storefront.mega-menu-texts-changed.v1',
  aggregateType: 'mega-menu',
  payload: {},
});

/**
 * The words of the left menu or the Browse menu that translators work on may have changed (Menus
 * PR 2.2): a version of one was published, or the older navigation page that still holds them was
 * approved. The aggregate is the menu, or that navigation page; its version is the published
 * version number. No text and no menu name: storefront's own subscriber re-reads what buyers see
 * of both menus and hands their words to translation, so a late or repeated delivery converges.
 */
export const StorefrontSiteMenuTextsChangedEvent = defineEvent({
  type: 'storefront.site-menu-texts-changed.v1',
  aggregateType: 'site-menu',
  payload: {},
});

/**
 * The words of a slider that translators work on may have changed (slider PR 4.2): a version was
 * published, or the slider was archived. The aggregate is the slider; its version is the published
 * version number, or the one after the newest for an archive. No text: storefront's own subscriber
 * re-reads the slider's current published version and hands its words to translation, so a late or
 * repeated delivery converges.
 */
export const StorefrontSliderTextsChangedEvent = defineEvent({
  type: 'storefront.slider-texts-changed.v1',
  aggregateType: 'slider',
  payload: {},
});

/**
 * The words of a popup that translators work on may have changed (popup upgrade PR 4.3): a popup
 * never approved was created, saved or copied, a version was approved, or the popup was archived.
 * The aggregate is the popup; its version is twice the popup's version number for a saved draft and
 * the next number for an approval, so no two changes share one. No text: storefront's own subscriber
 * re-reads the popup (its live version once approved, else its draft) and hands its words to
 * translation, so a late or repeated delivery converges.
 */
export const StorefrontPopupTextsChangedEvent = defineEvent({
  type: 'storefront.popup-texts-changed.v1',
  aggregateType: 'popup',
  payload: {},
});

/**
 * A slider that buyers see needs an admin (slider PR 4.2, design v5 section 9): a slide ends soon,
 * a slide's link no longer opens, or a page shows it with no slide to show. Recorded once per new
 * warning by the hourly health check. The aggregate is the slider's alert stream (a fixed id made
 * from the slider's, so it never meets the numbers of its texts event); its version counts the
 * alerts. Notifications shows it to the admins who edit slides. The slider id and the warning
 * only; no name or text.
 */
export const StorefrontSliderAlertEvent = defineEvent({
  type: 'storefront.slider-alert.v1',
  aggregateType: 'slider-alert',
  payload: {
    sliderId: eventField.id(),
    alert: eventField.enumOf(SLIDER_ALERTS),
  },
});

/**
 * Something about a page's schedule needs an admin (page editor PR 4.1, design v5 section 8): it
 * published late, was refused, came back after its return time, or its return was skipped or
 * refused. The aggregate is the page; the version is the schedule's page version number at the
 * step. Notifications shows it to the admins who may publish pages. No title or text.
 */
export const StorefrontPageScheduleAlertEvent = defineEvent({
  type: 'storefront.page-schedule-alert.v1',
  aggregateType: 'page',
  payload: {
    scheduleId: eventField.id(),
    alert: eventField.enumOf(SCHEDULE_ALERTS),
  },
});

export const STOREFRONT_EVENTS: readonly EventDefinition[] = [
  StorefrontPageScheduleAlertEvent,
  StorefrontFooterPublishedEvent,
  StorefrontSeoIndexingChangedEvent,
  StorefrontSeoIndexingChangedV2Event,
  StorefrontInfoPagePublishedEvent,
  StorefrontShowcaseTextsChangedEvent,
  StorefrontMegaMenuTextsChangedEvent,
  StorefrontSiteMenuTextsChangedEvent,
  StorefrontSliderTextsChangedEvent,
  StorefrontPopupTextsChangedEvent,
  StorefrontSliderAlertEvent,
];
