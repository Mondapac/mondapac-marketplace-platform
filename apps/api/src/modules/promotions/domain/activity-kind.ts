/** What happened to a promotion, as its activity names it. */
export const ACTIVITY_KINDS = [
  'created',
  'edited',
  'paused',
  'stopped-for-budget',
  'resumed',
  'budget-changed',
  'approval-requested',
  'approved',
  'declined',
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
