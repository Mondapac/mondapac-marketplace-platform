// The contact form's topics and the "Help with order" reasons (footer pages phase 2). The topic
// values are the API's (`notifications/support-messages`); a reason opens the form on its topic,
// with the reason's words at the start of the message.

export const CONTACT_TOPICS = [
  'order-problem',
  'delivery',
  'refund',
  'account',
  'certificates',
  'selling',
  'other',
] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number];

export const isContactTopic = (value: unknown): value is ContactTopic =>
  CONTACT_TOPICS.some((topic) => topic === value);

/** The five reasons of the "Help with order" box, in order, each with the topic it opens. */
export const ORDER_HELP_REASONS = [
  { reason: 'missing-damaged', topic: 'order-problem' },
  { reason: 'wrong-item', topic: 'order-problem' },
  { reason: 'late', topic: 'delivery' },
  { reason: 'cancel-change', topic: 'order-problem' },
  { reason: 'payment-refund', topic: 'refund' },
] as const satisfies readonly { reason: string; topic: ContactTopic }[];
export type OrderHelpReason = (typeof ORDER_HELP_REASONS)[number]['reason'];

export const isOrderHelpReason = (value: unknown): value is OrderHelpReason =>
  ORDER_HELP_REASONS.some((entry) => entry.reason === value);

export const CONTACT_LIMITS = { name: 100, email: 254, orderReference: 40, message: 3000 } as const;

/** The contact form's answer, kept by the form between sends (works without JavaScript). */
export interface ContactFormState {
  /** `outdated`: this tab is from before a release, so no send from it can work. */
  readonly kind: 'idle' | 'sent' | 'invalid' | 'throttled' | 'failed' | 'outdated';
  /** Field name to error kind, for `invalid`. */
  readonly fields: Readonly<Record<string, 'required' | 'format' | 'length'>>;
  /** What the shopper typed, given back so nothing is lost when the page renders again. */
  readonly values: Readonly<Record<string, string>>;
}

export const IDLE_CONTACT_FORM: ContactFormState = { kind: 'idle', fields: {}, values: {} };
