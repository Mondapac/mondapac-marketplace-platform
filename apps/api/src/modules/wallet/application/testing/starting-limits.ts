import type { WalletLimits, WalletLimitsReader, WalletPolicy } from '../ports/wallet-policy';

/** The numbers of a Market where no admin changed one, with `changed` on top (read at every call). */
export const startingLimitsReader = (
  policy: Pick<WalletPolicy, 'startingLimits'>,
  changed: () => Partial<WalletLimits> = () => ({}),
): WalletLimitsReader => ({
  inForceAt(market) {
    const limits = policy.startingLimits(market);
    if (limits === null) return Promise.reject(new Error('wallet: no settings in this Market'));
    return Promise.resolve({ ...limits, ...changed() });
  },
});
