import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';
import { SUPPORTED_LANGUAGE_CODES } from './supported-languages';

// The events languages publishes (ADR-0057 decision 7): one per transition of a Market language,
// carrying the language code only. The aggregate is the Market language row (its id and version);
// the Market is on the envelope. Never a reason or an admin: those are on the history row. The
// catalogue snapshot (`test/contracts/event-catalogue.snapshot.json`) changes with every type here.

const AGGREGATE_TYPE = 'market-language';
const payload = { language: eventField.enumOf(SUPPORTED_LANGUAGE_CODES) };

/** An admin added a language to the Market as a Draft. */
export const LanguageAdded = defineEvent({
  type: 'languages.language-added.v1',
  aggregateType: AGGREGATE_TYPE,
  payload,
});

/** An admin published a language (from Draft or Turned off): buyers may now choose it. */
export const LanguagePublished = defineEvent({
  type: 'languages.language-published.v1',
  aggregateType: AGGREGATE_TYPE,
  payload,
});

/**
 * An admin turned a published language off: its buyers see the default language. Notifications
 * makes it an admin notice for the admins who may manage languages (the alert of decision 7).
 */
export const LanguageTurnedOff = defineEvent({
  type: 'languages.language-turned-off.v1',
  aggregateType: AGGREGATE_TYPE,
  payload,
});

/** An admin removed a Draft that was never published. */
export const LanguageRemoved = defineEvent({
  type: 'languages.language-removed.v1',
  aggregateType: AGGREGATE_TYPE,
  payload,
});

/** Every event type languages publishes, registered with the event catalogue at boot. */
export const LANGUAGES_EVENTS: readonly EventDefinition[] = [
  LanguageAdded,
  LanguagePublished,
  LanguageTurnedOff,
  LanguageRemoved,
];
