// Programs and plans as data (membership plan v5.2 section 2; ADR-0063). A key is an address inside
// the module (the seed, `seller_plans.plan_code`); no rule anywhere decides by it.

export const PROGRAM_AUDIENCES = ['buyer', 'seller'] as const;
export type ProgramAudience = (typeof PROGRAM_AUDIENCES)[number];
export const PROGRAM_STATUSES = ['off', 'on', 'retired'] as const;
export type ProgramStatus = (typeof PROGRAM_STATUSES)[number];

/** The program of the three plans of M1, one per Market, made by `memberships.seed-seller-plans`. */
export const SELLER_PROGRAM_KEY = 'seller-plans';
export const SELLER_PROGRAM_NAME = 'Seller plans';
