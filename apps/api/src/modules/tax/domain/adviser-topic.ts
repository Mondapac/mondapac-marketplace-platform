// What the tax adviser has to answer (ADR-0073 decision 4), one lock each.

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
] as const;
export type AdviserTopic = (typeof ADVISER_TOPICS)[number];

/**
 * Topics whose confirmed answer the software does not follow yet: they stay closed until the change that
 * makes the calculation match the answer takes them off this list. `platform-discounts`: a discount
 * Mondapac pays must not lower the seller's taxable amount, and today it does.
 */
export const TOPICS_ON_HOLD: ReadonlySet<AdviserTopic> = new Set<AdviserTopic>([
  'platform-discounts',
]);

/** Whether a recorded answer on the topic opens it. */
export const opensTopic = (topic: AdviserTopic, verdict: 'confirmed' | 'must-change'): boolean =>
  verdict === 'confirmed' && !TOPICS_ON_HOLD.has(topic);
