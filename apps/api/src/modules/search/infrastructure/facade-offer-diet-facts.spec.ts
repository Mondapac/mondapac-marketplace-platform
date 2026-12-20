import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CatalogFacade, OfferDietFacts } from '../../catalog';
import { FacadeOfferDietFacts } from './facade-offer-diet-facts';

// The index reads catalog's buyer-facing diet facts (DA2 part 3): no partial answer, ever.

const offer = (n: number): Id<'Offer'> => {
  const parsed = parseId<'Offer'>(`00000000-0000-7000-8000-${String(n).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};

describe('FacadeOfferDietFacts', () => {
  const context = {} as CallContext;
  const facts: OfferDietFacts = {
    recorded: true,
    reviewed: true,
    contains: ['milk'],
    mayContain: ['peanut'],
    statementComplete: true,
    freeFrom: ['egg'],
    diets: ['vegetarian'],
  };

  it('answers the recorded facts in calls of at most 200 Offers and leaves "not recorded" out', async () => {
    const calls: number[] = [];
    const catalog = {
      dietFacts: (_c: CallContext, ids: readonly Id<'Offer'>[]) => {
        calls.push(ids.length);
        return Promise.resolve(
          ok(
            new Map<Id<'Offer'>, OfferDietFacts>(
              ids.map((id, n) => [id, n % 2 === 0 ? facts : { recorded: false }]),
            ),
          ),
        );
      },
    } as unknown as CatalogFacade;
    const ids = Array.from({ length: 250 }, (_, n) => offer(n + 1));
    const answer = await new FacadeOfferDietFacts(catalog).dietFacts(context, [...ids, ids[0]!]);
    expect(calls).toEqual([200, 50]);
    expect(answer?.size).toBe(125);
    expect(answer?.get(offer(1))).toEqual({
      contains: ['milk'],
      mayContain: ['peanut'],
      statementComplete: true,
      freeFrom: ['egg'],
      diets: ['vegetarian'],
    });
    expect(answer?.has(offer(2))).toBe(false);
  });

  it('is null on a refusal or a fault (catalog.unavailable: the shop level could not be read)', async () => {
    const refused = {
      dietFacts: () => Promise.resolve(err({ code: 'catalog.unavailable' })),
    } as unknown as CatalogFacade;
    const thrown = {
      dietFacts: () => Promise.reject(new Error('down')),
    } as unknown as CatalogFacade;
    expect(await new FacadeOfferDietFacts(refused).dietFacts(context, [offer(1)])).toBeNull();
    expect(await new FacadeOfferDietFacts(thrown).dietFacts(context, [offer(1)])).toBeNull();
  });
});
