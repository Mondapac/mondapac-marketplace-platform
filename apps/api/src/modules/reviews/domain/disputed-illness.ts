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

/** The log's reason of an author's edit that leaves the title and the text as they were. */
export const SAME_TEXT_EDIT = 'author-same-text';
/** The log's reason of an author's edit that changes the title or the text. */
export const TEXT_EDIT = 'author';

/**
 * Where a shop's dispute of the review stands: `waiting` for a person, `let-stand` once a person let
 * this text stand (it is not hidden again), else `none`. Only the author's new words end a
 * `let-stand`; new stars, tags or photos do not. A dispute waits on while the author edits or
 * deletes the review, so that neither goes round the check. `history` is the log, oldest first.
 */
export function disputeState(
  history: readonly {
    readonly action: string;
    readonly reasonCode: string;
    readonly byModerator: boolean;
  }[],
): 'none' | 'waiting' | 'let-stand' {
  let state: 'none' | 'waiting' | 'let-stand' = 'none';
  let disputed = false;
  for (const { action, reasonCode, byModerator } of history) {
    if (action === 'hold' && reasonCode === ILLNESS_DISPUTED) {
      disputed = true;
      state = 'waiting';
    } else if (byModerator) {
      if (disputed && (action === 'publish' || action === 'restore')) state = 'let-stand';
      else if (action === 'hide' || action === 'remove') state = 'none';
    } else if (action === 'publish' || action === 'auto-hold') {
      // A new review took the place of a deleted one.
      disputed = false;
      state = 'none';
    } else if (action === 'author-edit' && reasonCode === TEXT_EDIT && state === 'let-stand') {
      disputed = false;
      state = 'none';
    }
  }
  return state;
}
