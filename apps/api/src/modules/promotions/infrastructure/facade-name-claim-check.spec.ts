import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CertificationFacade } from '../../certification';
import { FacadeNameClaimCheck } from './facade-name-claim-check';

const context = testCallContext(testMarketContext('AU', 'default'), 'anonymous');
const over = (matchClaimTerms: (...asked: unknown[]) => unknown) =>
  new FacadeNameClaimCheck({ matchClaimTerms } as unknown as CertificationFacade);

describe('FacadeNameClaimCheck', () => {
  let logged: jest.SpyInstance;
  beforeEach(() => {
    logged = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => logged.mockRestore());

  it('asks certification with the caller’s own context and says whether a term matched', async () => {
    const asked = jest.fn(() => Promise.resolve(ok([[{ typeCode: 'halal', span: null }]])));

    expect(await over(asked).holdsClaim(context, 'Gift')).toBe(true);
    expect(asked).toHaveBeenCalledWith(context, [{ locale: 'und', text: 'Gift' }]);
    expect(await over(() => Promise.resolve(ok([[]]))).holdsClaim(context, 'Gift')).toBe(false);
  });

  it.each([
    ['a refusal', () => Promise.resolve(err({ code: 'certification.unavailable' }))],
    ['a fault', () => Promise.reject(new Error('down'))],
    ['an answer for no text', () => Promise.resolve(ok([]))],
    ['an answer that is not lists', () => Promise.resolve(ok(['x']))],
  ])('is unknown on %s, never "no claim", and logs no name', async (_, answer) => {
    expect(await over(answer).holdsClaim(context, 'Secret name')).toBeNull();
    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).not.toContain('Secret name');
  });
});
