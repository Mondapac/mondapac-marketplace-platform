/**
 * The parts of a complete draft (brief AC 5), in a fixed order: details with the tax question,
 * activities, address, number, slug. Which setup step asks for a part is `STEP_OF_PART`
 * (setup-steps.ts). The identifier is a part only when the Market requires it (design 3.1, Q3).
 */
export const DRAFT_PARTS = [
  'storeName',
  'businessName',
  'phone',
  'taxRegistration',
  'activity',
  'address',
  'timezone',
  'identifier',
  'slug',
] as const;
export type DraftPart = (typeof DRAFT_PARTS)[number];
