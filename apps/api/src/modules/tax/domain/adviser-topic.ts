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
  'platform-free-delivery',
  'gifts-and-credit',
  'costs',
  'accounting-method',
  'seller-points',
  // The lawyer's: other modules ask for them through the platform port `LEGAL_TOPIC_GATE`.
  'guest-sign-up-forms',
  'push-marketing',
  'google-one-tap',
] as const;
export type AdviserTopic = (typeof ADVISER_TOPICS)[number];

/**
 * Topics that open something not settled yet: they stay closed, also when confirmed, until a change takes
 * them off this list. `platform-free-delivery`: how GST counts on a delivery that Mondapac pays is not
 * answered, and checkout has no rule for it (ADR-0073, addendum of 2026-12-26, point 6). `seller-points`: the document
 * a shop gets for the extra points it pays for is not built (ADR-0081). `google-one-tap`: an admin can save another
 * Google client in Connections, and nothing pins it yet (FE-20261227-connections-one-tap-pinned-client). `push-marketing`: the consent does
 * not record which limits the buyer saw (FE-20261226-push-consent-shown-limits).
 */
export const TOPICS_ON_HOLD: ReadonlySet<AdviserTopic> = new Set<AdviserTopic>([
  'platform-free-delivery',
  'seller-points',
  'google-one-tap',
  'push-marketing',
]);

/** Whether a recorded answer on the topic opens it. */
export const opensTopic = (topic: AdviserTopic, verdict: 'confirmed' | 'must-change'): boolean =>
  verdict === 'confirmed' && !TOPICS_ON_HOLD.has(topic);
