import { keyFacts } from './translation';

describe('the facts a sync stores on a key', () => {
  it.each([
    ['header.search', 'Search', { area: 'header', claimWord: false }],
    ['product.badge', 'Certified halal', { area: 'product', claimWord: true }],
    // Every text of a legal page counts, whatever it says.
    ['legal.terms.p1.b0', 'Who we are', { area: 'legal', claimWord: true }],
    ['identity.mail.welcome.subject', 'Welcome', { area: 'emails', claimWord: false }],
  ])('%s: %s', (key, english, facts) => {
    expect(keyFacts(key, english)).toEqual(facts);
  });
});
