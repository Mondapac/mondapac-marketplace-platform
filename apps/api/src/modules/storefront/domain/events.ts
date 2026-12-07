import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';

/**
 * An admin changed the Market's search-engine indexing switch (SEO admin plan, decision 6). Carries
 * the new version of the SEO settings and nothing else: the Market is on the envelope, there is no
 * actor (events carry none, ADR-0018 decision 4) and no value (a consumer reads the setting). The
 * senior-admin mail of package S6 listens to it.
 */
export const StorefrontSeoIndexingChangedEvent = defineEvent({
  type: 'storefront.seo-indexing-changed.v1',
  aggregateType: 'seo-settings',
  payload: { version: eventField.integer() },
});

/**
 * A platform admin published a version of an information page (help, about, the legal pages; the
 * `system.info` template). The aggregate is the page; its version is the published version number.
 * No text: storefront's own subscriber re-reads the page's current published version and hands its
 * words to translation (footer pages phase 0, PR 3), so a late or repeated delivery converges.
 */
export const StorefrontInfoPagePublishedEvent = defineEvent({
  type: 'storefront.info-page-published.v1',
  aggregateType: 'page',
  payload: { versionNo: eventField.integer() },
});

export const STOREFRONT_EVENTS: readonly EventDefinition[] = [
  StorefrontSeoIndexingChangedEvent,
  StorefrontInfoPagePublishedEvent,
];
