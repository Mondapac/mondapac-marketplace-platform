import { COMMISSION_TAX_FACADE } from '../../tax/contracts/commission-tax.contract';

// Violation: pricing may call tax, but works out no tax on the commission.
export const token = COMMISSION_TAX_FACADE;
