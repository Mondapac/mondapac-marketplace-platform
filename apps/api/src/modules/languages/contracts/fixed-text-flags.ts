import type { CallContext } from '@mondapac/shared-kernel';

/**
 * The flag "Needs human review" on the names of the fixed lists (ADR-0068 decision 5), for a load that writes
 * AI drafts of them through the modules that own them. Rule `system`.
 */
export interface FixedTextFlags {
  /**
   * Flags the names that the load has just written in the language: `category:<slug>`, `attribute:<code>`,
   * `value:<attribute>/<value>`, `tag:<slug>` or `certificate:<code>`. Once per load, right after it: a later
   * call would flag again what a person has reviewed. `unknown`: no active entry with a name in the language.
   * On `languages.conflict` nothing was written: call again, else the names stay without a flag.
   */
  flag(
    context: CallContext,
    language: string,
    refs: readonly string[],
  ): Promise<
    | { readonly ok: true; readonly flagged: number; readonly unknown: readonly string[] }
    | { readonly ok: false; readonly code: string }
  >;
}

export const FIXED_TEXT_FLAGS = Symbol('FIXED_TEXT_FLAGS');
