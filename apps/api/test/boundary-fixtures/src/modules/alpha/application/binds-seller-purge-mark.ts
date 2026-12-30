import { IDENTITY_SELLER_PURGE_MARK } from '../../identity/contracts/seller-purge-mark.binding';

// Violation: only sellers may bind identity's question about a purged application.
export const purgeMarkBinding = IDENTITY_SELLER_PURGE_MARK;
