import { OWN_TAX_STATUS_FACADE } from '../../tax/contracts/own-tax-status.contract';

// Violation: pricing may call tax, but reads no status of Mondapac.
export const token = OWN_TAX_STATUS_FACADE;
