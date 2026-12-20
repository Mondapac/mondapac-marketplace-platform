import { STATEMENT_COMPLETE_FACET, statementCoverage } from './diet-facets';

describe('statementCoverage', () => {
  const row = (productId: string, complete: boolean) => ({
    productId,
    facets: complete ? [STATEMENT_COMPLETE_FACET, 'food-free-from=milk'] : ['food-diet=vegan'],
  });

  it('is null for a cut read and for an empty scope', () => {
    expect(statementCoverage(null)).toBeNull();
    expect(statementCoverage([])).toBeNull();
  });

  it('counts each product once, complete when any of its Offers is', () => {
    expect(statementCoverage([row('a', true), row('a', false), row('b', false)])).toBe(50);
    expect(statementCoverage([row('a', false), row('a', true)])).toBe(100);
  });

  it('gives the share of complete products in percent', () => {
    expect(statementCoverage([row('a', true), row('b', false), row('c', false)])).toBeCloseTo(
      33.33,
      2,
    );
    expect(statementCoverage([row('a', false)])).toBe(0);
  });
});
