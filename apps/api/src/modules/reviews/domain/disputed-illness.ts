import { holdsBlockedTerm } from '@mondapac/shared-kernel';
import type { ReviewText } from './text-checks';

// The lawyer's answer 15 (26 December 2026): a published review that says a product made someone
// sick, and that the shop says is not true, is hidden until a person has checked it. The shop only
// disputes; it never decides. So that the rule cannot be used to silence buyers, the review has to
// mention an illness (the Market's words), it waits in the queue with a time to check it by, a
// person ends the wait, and a text that a person let stand after a dispute is not hidden again.

/** The shop's report reason that starts it, and the reason code of the hold in the log. */
export const ILLNESS_DISPUTED = 'illness-disputed';

/** Whether the title or the text holds one of the Market's illness words. */
export function mentionsIllness(text: ReviewText, terms: readonly string[]): boolean {
  const joined = [text.title, text.body].filter((part): part is string => part !== null).join('\n');
  return joined !== '' && holdsBlockedTerm(joined, terms);
}

/**
 * Whether a person already let this text stand after a dispute. The author's own later change (an
 * edit, or a new review in place of a deleted one) is a new text, which nobody has checked.
 * `history` is the review's log, oldest first.
 */
export function wasLetStandAfterDispute(
  history: readonly {
    readonly action: string;
    readonly reasonCode: string;
    readonly byModerator: boolean;
  }[],
): boolean {
  let disputed = false;
  let letStand = false;
  for (const { action, reasonCode, byModerator } of history) {
    if (action === 'hold' && reasonCode === ILLNESS_DISPUTED) {
      disputed = true;
      letStand = false;
    } else if (byModerator && (action === 'publish' || action === 'restore')) {
      letStand = disputed;
    } else if (!byModerator && (action === 'publish' || action === 'auto-hold')) {
      disputed = false;
      letStand = false;
    } else if (action === 'author-edit' && letStand) {
      // An edit while the dispute still waits is part of what the person then checks.
      disputed = false;
      letStand = false;
    }
  }
  return letStand;
}
