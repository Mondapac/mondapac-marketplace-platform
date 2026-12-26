import { missingDetailsLink } from './missing-details-email';

describe('missingDetailsLink', () => {
  it('builds the link with the filter on any configured page', () => {
    expect(missingDetailsLink('https://s.test/a?x=1')).toBe(
      'https://s.test/a?x=1&filter=missing-details',
    );
  });
});
