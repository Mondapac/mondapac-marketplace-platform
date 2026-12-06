import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';

/**
 * The state of a buyer language in one Market (ADR-0057 decisions 5 and 7). `ready to publish` is
 * not a state: the publish gate computes it. The Market's default language is not a row and is
 * always Published.
 */
export const LANGUAGE_STATES = ['draft', 'published', 'turned-off'] as const;
export type LanguageState = (typeof LANGUAGE_STATES)[number];

/** What a history row records as the state after a change: a removed Draft has no state left. */
export const LANGUAGE_HISTORY_STATES = [...LANGUAGE_STATES, 'removed'] as const;
export type LanguageHistoryState = (typeof LANGUAGE_HISTORY_STATES)[number];

/** The transitions an admin asks for. */
export type LanguageTransition = 'publish' | 'turn-off' | 'remove';

export type TransitionRefusal = { readonly code: 'languages.state-invalid' };

/**
 * The state after `transition`, or a refusal (decision 7): publish from Draft or Turned off; turn
 * off only a Published language; remove only a Draft that was never published.
 */
export function nextState(
  from: LanguageState,
  transition: LanguageTransition,
  everPublished: boolean,
): Result<LanguageHistoryState, TransitionRefusal> {
  switch (transition) {
    case 'publish':
      return from === 'published' ? err({ code: 'languages.state-invalid' }) : ok('published');
    case 'turn-off':
      return from === 'published' ? ok('turned-off') : err({ code: 'languages.state-invalid' });
    case 'remove':
      return from === 'draft' && !everPublished
        ? ok('removed')
        : err({ code: 'languages.state-invalid' });
  }
}

/** The longest reason an admin may give (the history CHECK holds the same bound). */
export const REASON_MAX_LENGTH = 500;

/**
 * A turn-off reason as the history keeps it: trimmed, 1 to {@link REASON_MAX_LENGTH} characters,
 * with no control or bidi-control characters (it is shown to other admins); else null.
 */
export function parseReason(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (text.length === 0 || [...text].length > REASON_MAX_LENGTH) return null;
  // Control characters other than tab and line feed, and every bidi mark (LRM, RLM, ALM, the
  // embeddings and the isolates). ZWNJ and ZWJ stay: Persian words need them.
  if (/[^\P{Cc}\t\n]|[\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/u.test(text)) return null;
  return text;
}
