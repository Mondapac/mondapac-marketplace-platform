import type { CallContext, Result } from '@mondapac/shared-kernel';

// The adviser topics (ADR-0073 decision 4): one lock per thing the tax adviser has to answer. A
// contract of its own and not a method of `TaxFacade`, so that dependency-cruiser can confine it:
// `tax-topics-contract-is-for-its-readers` lets only the listed readers import it, and
// `contracts/index.ts` does not export it.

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

/** What a reader of a topic asks. It never learns the answer, the adviser or the letter. */
export interface AdviserTopicsFacade {
  /**
   * Which of the asked topics are open in the Market now: the recorded answer of the adviser says the
   * plan is right. For any actor, the system included. Opens a unit of its own: ask it before a unit,
   * never inside one. `tax.unavailable` is a fault, not a "no": a request then does as if the topic
   * were closed, a job tries again. Closing a topic counts for what is new; what was sold, granted or
   * published before keeps its promise.
   */
  openTopics(
    context: CallContext,
    topics: readonly AdviserTopic[],
  ): Promise<Result<ReadonlySet<AdviserTopic>, { readonly code: 'tax.unavailable' }>>;
}

/** Nest token of the {@link AdviserTopicsFacade}, provided and exported by `TaxModule`. */
export const ADVISER_TOPICS_FACADE = Symbol('ADVISER_TOPICS_FACADE');

/**
 * Whether every one of `topics` is open. Throws on a fault, so that a job tries again and never
 * remembers a "no"; a request catches it and does as if the topic were closed.
 */
export async function topicsAreOpen(
  tax: AdviserTopicsFacade,
  context: CallContext,
  topics: readonly AdviserTopic[],
): Promise<boolean> {
  const read = await tax.openTopics(context, topics);
  if (!read.ok) throw new Error(`tax topics: ${read.error.code}`);
  return topics.every((topic) => read.value.has(topic));
}
