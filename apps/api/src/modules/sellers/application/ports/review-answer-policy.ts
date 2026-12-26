import type { CallContext } from '@mondapac/shared-kernel';
import type { ReviewAnswerRule } from '../../domain/review-due-time';

/**
 * When an application of the Market is answered (ADR-0071 decision 5): the admin's number of days on
 * the Market's calendar. Null when it cannot be read or the Market has no sellers; the seller is then
 * promised no time. Read before a unit, never inside one.
 */
export interface ReviewAnswerPolicy {
  ruleOf(context: CallContext): Promise<ReviewAnswerRule | null>;
}

export const REVIEW_ANSWER_POLICY = Symbol('REVIEW_ANSWER_POLICY');
