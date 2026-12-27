import { err, ok, type CallContext } from '@mondapac/shared-kernel';
import type { CommissionTaxFacade } from '../../tax/contracts/commission-tax.contract';
import { FacadeCommissionTax } from './facade-commission-tax';

const context = {} as CallContext;
const terms = { rateBps: 1000, method: 'on-top' as const };
const on = (termsInForce: CommissionTaxFacade['termsInForce']) =>
  new FacadeCommissionTax({ termsInForce });

describe('FacadeCommissionTax', () => {
  it("passes tax's answer on, and says so when there is none", async () => {
    for (const answer of [terms, null]) {
      expect(await on(() => Promise.resolve(ok(answer))).termsInForce(context)).toEqual(answer);
    }
    const refused = on(() => Promise.resolve(err({ code: 'tax.unavailable' })));
    const broken = on(() => Promise.reject(new Error('down')));
    for (const facade of [refused, broken]) {
      expect(await facade.termsInForce(context)).toBe('unavailable');
    }
  });

  it('works a commission out as tax does', () => {
    const facade = on(() => Promise.reject(new Error('not asked')));
    expect(facade.split(terms, 1650n)).toEqual({ commission: 1650n, tax: 165n });
  });
});
