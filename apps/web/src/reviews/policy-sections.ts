// The sections of the Review policy's built-in text (app/review-policy/page.tsx) and the message
// keys of each (catalogue `review-policy`), in order.

/** A block of a built-in section: a paragraph key, or the item keys of one list. */
export type PolicyBlock = string | readonly string[];

export const POLICY_SECTIONS: readonly (readonly [string, readonly PolicyBlock[]])[] = [
  ['who', ['p1', 'p2', 'p3', 'p4', 'p5']],
  ['what', ['p1', 'p2', 'p3', 'p4']],
  ['honest', ['p1', 'p2', 'p3']],
  ['incentives', ['p1', 'p2', 'p3']],
  ['checks', ['p1', 'p2', 'p3', 'p4']],
  ['takedown', ['p1', ['item1', 'item2', 'item3', 'item4', 'item5', 'item6', 'item7'], 'p2', 'p3']],
  ['photos', ['p1', 'p2', 'p3']],
  ['sellers', ['p1', 'p2', 'p4', 'p3']],
  ['report', ['p1', 'p2']],
  ['helpful', ['p1', 'p2']],
  ['yours', ['p1', 'p2', 'p3', 'p4', 'p5']],
  ['certificates', ['p1']],
  ['contact', ['p1']],
];
