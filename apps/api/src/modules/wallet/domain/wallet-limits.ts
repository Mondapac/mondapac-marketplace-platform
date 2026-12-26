import type { LimitDefinition } from '../../../platform/dated-limits';

// The wallet's numbers an admin sets (commission, payouts and money settings, PR 6), with the hard
// limits no admin session can pass. `limit_versions_amount_check` holds the same ones, and
// `limit_versions_second_admin_check` the two caps that need a second admin to go up.

export const WALLET_LIMIT_SETTINGS = [
  'balance-cap',
  'promo-expiry-months',
  'admin-issue-cap',
  'admin-daily-cap',
  'request-expiry-days',
  'expiring-soon-days',
  'spend-confirm-above',
] as const;
export type WalletLimitSetting = (typeof WALLET_LIMIT_SETTINGS)[number];

/** What happened to a number, for the notice of the admins. */
export const WALLET_LIMIT_NEWS = [
  /** A second admin has to approve it. */
  'waiting',
  /** It starts after the wait. */
  'scheduled',
  /** In force at once. */
  'changed',
  'cancelled',
  /** Its wait ended: in force. */
  'started',
] as const;
export type WalletLimitNews = (typeof WALLET_LIMIT_NEWS)[number];

export const WALLET_LIMIT_DEFINITIONS: readonly LimitDefinition<WalletLimitSetting>[] = [
  {
    setting: 'balance-cap',
    unit: 'money',
    min: 1n,
    max: 200_000n,
    waits: 'raise',
    secondAdmin: false,
  },
  // Shorter takes something from the buyers, longer costs the platform: both wait.
  {
    setting: 'promo-expiry-months',
    unit: 'months',
    min: 3n,
    max: 60n,
    waits: 'any',
    secondAdmin: false,
  },
  // Zero: every credit an admin gives needs a second admin.
  {
    setting: 'admin-issue-cap',
    unit: 'money',
    min: 0n,
    max: 50_000n,
    waits: 'raise',
    secondAdmin: true,
  },
  {
    setting: 'admin-daily-cap',
    unit: 'money',
    min: 0n,
    max: 200_000n,
    waits: 'raise',
    secondAdmin: true,
  },
  {
    setting: 'request-expiry-days',
    unit: 'days',
    min: 1n,
    max: 30n,
    waits: 'none',
    secondAdmin: false,
  },
  {
    setting: 'expiring-soon-days',
    unit: 'days',
    min: 1n,
    max: 90n,
    waits: 'none',
    secondAdmin: false,
  },
  // Zero: every spend needs a recent confirmation of the buyer.
  {
    setting: 'spend-confirm-above',
    unit: 'money',
    min: 0n,
    max: 100_000n,
    waits: 'raise',
    secondAdmin: false,
  },
];
