// Answers of the routes of the tax adviser's answers (apps/api tax adviser-answers.controller.ts).
// Reading needs the protected `tax.adviser-answer.view`, every change `tax.adviser-answer.manage`;
// recording and withdrawing also need a two-step code given for the answer's `subject`.

export const ANSWERS_VIEW_PERMISSION = 'tax.adviser-answer.view';
export const ANSWERS_MANAGE_PERMISSION = 'tax.adviser-answer.manage';
export const ANSWERS_PATH = 'tax/admin/adviser-answers';
export const LETTERS_PATH = 'tax/admin/adviser-letters';
export const ANSWERS_HREF = '/settings/tax/answers';
export const QUESTIONS_HREF = `${ANSWERS_HREF}/questions`;
export const ANSWER_RECORD_ACTION = 'tax.adviser-answer.record';
export const ANSWER_WITHDRAW_ACTION = 'tax.adviser-answer.withdraw';

/** What the API accepts. */
export const ANSWER_MAX = 4000;
export const ADVISER_NAME_MAX = 200;
export const ADVISER_NUMBER_MAX = 32;
export const FIRST_ANSWER_DAY = '2000-01-01';
export const LETTER_ACCEPT =
  '.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp';
export const MAX_LETTER_BYTES = 5 * 1024 * 1024;

/** What the tax adviser answers. */
export const TAX_TOPICS = [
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
] as const;
/** What the lawyer answers. */
export const LEGAL_TOPICS = ['guest-sign-up-forms', 'push-marketing', 'google-one-tap'] as const;
export const TOPICS = [...TAX_TOPICS, ...LEGAL_TOPICS] as const;
export type Topic = (typeof TOPICS)[number];

export type Verdict = 'confirmed' | 'must-change';
export type TopicState = 'waiting' | 'must-change' | 'on-hold' | 'answered' | 'in-use';

export interface AnswerStep {
  readonly at: string;
  readonly by: string | null;
  readonly reason: string | null;
}

export interface AdviserAnswer {
  readonly id: string;
  readonly version: number;
  readonly status: 'draft' | 'recorded' | 'replaced' | 'withdrawn';
  readonly verdict: Verdict;
  readonly answer: string;
  readonly adviserName: string;
  readonly adviserNumber: string;
  /** The day the adviser answered. */
  readonly answeredOn: string;
  /** Null: no letter is kept with the answer. */
  readonly letterId: string | null;
  /** False without a letter, and once it is past its retention period. */
  readonly letterStored: boolean;
  readonly subject: string;
  /** The code of what stops this admin from recording the prepared answer; null when nothing does. */
  readonly blockedBy: string | null;
  readonly prepared: AnswerStep;
  readonly recorded: AnswerStep | null;
  readonly ended: AnswerStep | null;
}

export interface AdviserTopic {
  readonly topic: Topic;
  readonly state: TopicState;
  readonly draft: AdviserAnswer | null;
  readonly recorded: AdviserAnswer | null;
  /** Ended answers, newest first. */
  readonly history: readonly AdviserAnswer[];
}

export interface AdviserAnswers {
  /** Today in the Market. */
  readonly today: string;
  readonly timeZone: string;
  readonly topics: readonly AdviserTopic[];
}

/** Closed even when confirmed, until all they open is settled (`TOPICS_ON_HOLD` of the API). */
export const TOPICS_ON_HOLD: readonly Topic[] = [
  'platform-free-delivery',
  'seller-points',
  'google-one-tap',
  'push-marketing',
];

export const isLegal = (topic: string): boolean =>
  (LEGAL_TOPICS as readonly string[]).includes(topic);

/** Only an answer that says the plan is right opens its topic. */
export const isOpen = (state: TopicState): boolean => state === 'answered' || state === 'in-use';
