import { defineEvent, eventField } from '@mondapac/shared-kernel';
import type { EventDefinition } from '@mondapac/shared-kernel';

/** The task types of the in-house model's settings (the stages are per task type, G6b). */
export const AI_IN_HOUSE_ROLLBACK_TASKS = ['chat', 'extract', 'write', 'vision'] as const;
/** The live stages an auto-rollback ends (G6d3). */
export const AI_IN_HOUSE_ROLLBACK_STAGES = ['percent', 'default'] as const;
/** The limit an auto-rollback passed: the error rate, or the rate of guard-rejected answers. */
export const AI_IN_HOUSE_ROLLBACK_REASONS = ['errors', 'guard'] as const;

/**
 * The in-house model's live stage of a task type was rolled back (AI Gateway G6e2; docs/design/
 * domain/platform-ai.md section 8, "Built in G6e2"): written by settings' notice adapter right
 * after the row of `platform.ai_in_house_rollbacks` is recorded, at most once per rollback. The
 * aggregate is the rollback (its UUIDv7 id), so its version is always 1. Codes only:
 * the task type, the stage and the limit passed; never a model's text, a count or a family (the
 * Mondapac Intelligence tab reads those). The Market is on the envelope. Notifications makes it
 * an admin bell notice for the admins who may resume the stage.
 */
export const AiInHouseRolledBack = defineEvent({
  type: 'settings.ai-in-house-rolled-back.v1',
  aggregateType: 'ai-in-house-rollback',
  payload: {
    task: eventField.enumOf(AI_IN_HOUSE_ROLLBACK_TASKS),
    stage: eventField.enumOf(AI_IN_HOUSE_ROLLBACK_STAGES),
    reason: eventField.enumOf(AI_IN_HOUSE_ROLLBACK_REASONS),
  },
});

/** What moved the blocked words list (codes only; never a word). */
export const BLOCKED_WORDS_CHANGES = [
  'words-added',
  'word-removed',
  'seeded',
  'words-moved',
  'category-changed',
] as const;

/**
 * The Market's blocked words list changed (unified blocked words, phase 2; design section 3): words
 * added or removed by an admin, or the starter list seeded. The aggregate is the list (its id in
 * `settings.blocked_word_lists`), the version its new version. The payload is the kind of change
 * only: never a word, a language or a category. Every server also compares the list version on its
 * own, since an event reaches one consumer and not every server.
 */
export const BlockedWordsChanged = defineEvent({
  type: 'settings.blocked-words-changed.v1',
  aggregateType: 'blocked-word-list',
  payload: {
    change: eventField.enumOf(BLOCKED_WORDS_CHANGES),
  },
});

/** The outside services of the Connections page (ADR-0080); connections.spec checks the catalogue. */
export const CONNECTION_SERVICE_CODES = [
  'google-sign-in',
  'facebook-sign-in',
  'abn-lookup',
  'mapbox-maps',
  'mapbox-search',
  'claude-bedrock',
  'claude-anthropic',
  'mondapac-intelligence',
  'stripe',
  'stripe-webhooks',
  'mondapac-drive',
  'uber-direct',
  'zoom2u',
  'doordash-drive',
  'auspost',
  'amazon-ses',
] as const;
export type ConnectionServiceCode = (typeof CONNECTION_SERVICE_CODES)[number];
export const CONNECTION_CHANGE_ACTIONS = [
  'saved',
  'replaced',
  'restored',
  'removed',
  'leaked',
  'confirmed',
] as const;

/**
 * An admin changed the key of an outside service (ADR-0080 decision 7). The aggregate is the
 * connection, the version its new version. Codes only: which service and what was done, never a value
 * nor its last characters. Notifications tells the other admins of the page. Servers do not follow it:
 * each compares the stored version on its own.
 */
export const ConnectionChangedEvent = defineEvent({
  type: 'settings.connection-changed.v1',
  aggregateType: 'service-connection',
  payload: {
    service: eventField.enumOf(CONNECTION_SERVICE_CODES),
    action: eventField.enumOf(CONNECTION_CHANGE_ACTIONS),
  },
});

/** Every event type settings publishes, registered with the event catalogue at boot. */
export const SETTINGS_EVENTS: readonly EventDefinition[] = [
  AiInHouseRolledBack,
  BlockedWordsChanged,
  ConnectionChangedEvent,
];
