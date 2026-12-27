// What the tax adviser and the lawyer have to answer (ADR-0073 decision 4), one lock each.

/** The closed list; a new topic comes with a migration (CHECK `adviser_answers_topic_check`). */
export const ADVISER_TOPICS = [
  'own-registration',
  'unregistered-sellers',
  'tax-invoice',
  'adjustment-document',
  'commission',
  'delivery',
  'platform-discounts',
  'gifts-and-credit',
  'costs',
  'accounting-method',
  // The lawyer's: other modules ask for them through the platform port `LEGAL_TOPIC_GATE`.
  'guest-sign-up-forms',
  'push-marketing',
  'google-one-tap',
] as const;
export type AdviserTopic = (typeof ADVISER_TOPICS)[number];

/**
 * Topics that open something not settled yet: they stay closed, also when confirmed, until a change takes
 * them off this list. `platform-discounts`: it also opens free delivery that Mondapac pays, and how GST
 * counts on that is not answered (ADR-0073, addendum of 2026-12-26).
 */
export const TOPICS_ON_HOLD: ReadonlySet<AdviserTopic> = new Set<AdviserTopic>([
  'platform-discounts',
]);

/** Whether a recorded answer on the topic opens it. */
export const opensTopic = (topic: AdviserTopic, verdict: 'confirmed' | 'must-change'): boolean =>
  verdict === 'confirmed' && !TOPICS_ON_HOLD.has(topic);
