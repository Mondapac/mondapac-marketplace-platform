import { SELLER_OWNER_SECOND_FACTOR } from '../../identity/contracts/seller-owner-second-factor.contract';
import { SELLER_BUSINESS_RECHECK } from '../../sellers/contracts/seller-business-recheck.contract';

// Allowed: the payout adapter asks both modules.
export const tokens = [SELLER_OWNER_SECOND_FACTOR, SELLER_BUSINESS_RECHECK];
