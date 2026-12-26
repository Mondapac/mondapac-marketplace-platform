import { SELLER_TAX_REGISTRATION } from '../../sellers/contracts/seller-tax-registration.contract';

// Violation: only tax may ask sellers who is registered; every other module asks tax.
export const token = SELLER_TAX_REGISTRATION;
