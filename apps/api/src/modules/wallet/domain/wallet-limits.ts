// The wallet's numbers an admin sets (commission and money settings, PR 6), with the hard bounds no
// admin can pass. The CHECK `limit_versions_amount_check` holds the same bounds.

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

export interface WalletLimitBounds {
  readonly unit: 'money' | 'months' | 'days';
  /** Minor units of the Market currency for `money`. */
  readonly min: bigint;
  readonly max: bigint;
}

export const WALLET_LIMIT_BOUNDS: Readonly<Record<WalletLimitSetting, WalletLimitBounds>> = {
  'balance-cap': { unit: 'money', min: 1n, max: 200_000n },
  'promo-expiry-months': { unit: 'months', min: 3n, max: 60n },
  // Zero: every credit an admin gives needs a second admin.
  'admin-issue-cap': { unit: 'money', min: 0n, max: 50_000n },
  'admin-daily-cap': { unit: 'money', min: 0n, max: 200_000n },
  'request-expiry-days': { unit: 'days', min: 1n, max: 30n },
  'expiring-soon-days': { unit: 'days', min: 1n, max: 90n },
  // Zero: every spend needs a recent confirmation of the buyer.
  'spend-confirm-above': { unit: 'money', min: 0n, max: 100_000n },
};

export const isWalletLimitSetting = (value: unknown): value is WalletLimitSetting =>
  (WALLET_LIMIT_SETTINGS as readonly unknown[]).includes(value);

export const isWithinBounds = (setting: WalletLimitSetting, amount: bigint): boolean => {
  const { min, max } = WALLET_LIMIT_BOUNDS[setting];
  return amount >= min && amount <= max;
};
