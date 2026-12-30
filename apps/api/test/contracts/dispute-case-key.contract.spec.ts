import { DISPUTE_CASE_KEY } from '../../src/modules/identity/application/use-cases/dispute-case-admins.use-case';
import { COMMISSION_PAYOUTS_DISPUTE_VIEW } from '../../src/modules/commission-payouts';

describe('the key of the admins who may look after a dispute', () => {
  it('is the one commission-payouts declares', () => {
    expect(DISPUTE_CASE_KEY).toBe(COMMISSION_PAYOUTS_DISPUTE_VIEW.key);
  });
});
