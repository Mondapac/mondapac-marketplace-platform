import type { CallContext } from '@mondapac/shared-kernel';

/** Marks names that the release has just given as "Needs human review" (ADR-0068 decision 5). */
export interface StartingNameFlags {
  /**
   * `refs`: `category:<slug>`, `attribute:<code>` or `value:<attribute>/<value>`. Right after the names were
   * written and only then: a later call would flag again what a person has reviewed. It never fails: the names
   * are live already, and an admin can set the mark by hand.
   */
  flag(context: CallContext, language: string, refs: readonly string[]): Promise<void>;
}

export const STARTING_NAME_FLAGS = Symbol('STARTING_NAME_FLAGS');
