import path from 'node:path';
import { readList, type ListedDeclaration } from './use-case-discovery';

// The store directory composes one list per Market and shares it between visitors and signed-in
// customers, so whoever asks first must get what everyone gets. That holds because every use case
// it reads through a facade runs under rule `anonymous`: the gate then swaps the caller for the
// Market's anonymous actor. use-cases.spec.ts keeps this list equal to the code; if one of these
// rules changes, the read can no longer be part of the shared composition.
const SHARED_SOURCES = [
  'catalog.business-activity-labels',
  'certification.certification-types',
  'certification.seller-valid-certificate-types',
  'ordering.seller-popularity',
  'pricing.offers-on-special',
  'promotions.view-free-shipping-threshold',
  'promotions.list-store-offers',
  'reviews.view-seller-summary',
  'sellers.published-store-directory',
  'shipping.delivery-availability',
];

describe('sources of the shared store directory', () => {
  const listed = readList<ListedDeclaration[]>(
    path.resolve(__dirname, '../contracts/access-declarations.json'),
  );

  it.each(SHARED_SOURCES)('%s runs as the anonymous actor, whoever asks', (name) => {
    expect(listed.find((entry) => entry.name === name)).toMatchObject({ rule: 'anonymous' });
  });
});
