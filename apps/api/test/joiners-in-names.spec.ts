import { parseSelector as adminProducts } from '../src/modules/catalog/application/use-cases/admin-products-list.use-case';
import { parseOfferListQuery } from '../src/modules/catalog/application/use-cases/own-offers-list.use-case';
import { parseListQuery as ownProducts } from '../src/modules/catalog/application/use-cases/own-products-list.use-case';
import { parseSavedFilterName as catalogName } from '../src/modules/catalog/domain/saved-filter';
import { parseCustomerSelector } from '../src/modules/customers/domain/customer-list';
import { parseSavedFilterName as customersName } from '../src/modules/customers/domain/saved-filter';
import { parseSavedFilterName as listsName } from '../src/modules/lists/domain/saved-filter-rules';
import { parseCampaignTerms } from '../src/modules/marketing/domain/campaign';
import { parseSavedFilterName as orderingName } from '../src/modules/ordering/domain/saved-view';
import { parseListRequest as sellers } from '../src/modules/sellers/domain/seller-list';

// Ordinary Persian and Hindi words hold a zero-width joiner. Every name and search a person types in
// a panel takes it, and refuses a text of joiners alone and every other hidden character.

const TERMS = {
  goal: 'REPEAT_ORDERS',
  kind: 'PLATFORM',
  startsAt: '2027-02-08T13:00:00Z',
  endsAt: '2027-03-10T14:00:00Z',
  budgetMinor: '50000',
};

describe.each<[string, (text: string) => { readonly ok: boolean }]>([
  ['the name of a catalogue filter', catalogName],
  ['the name of a customer filter', customersName],
  ['the name of an order view', orderingName],
  ['the name of any other saved filter', listsName],
  ['the name of a campaign', (name) => parseCampaignTerms({ ...TERMS, name }, [])],
  ['the search of the admin products', (q) => adminProducts({ q })],
  ['the search of a store’s products', (q) => ownProducts({ q })],
  ['the search of a store’s offers', (q) => parseOfferListQuery({ q })],
  ['the search of the customers', (q) => parseCustomerSelector({ q })],
  ['the search of the stores', (search) => sellers({ search })],
])('%s', (_, parse) => {
  it.each(['روش\u200Cهای تازه', 'क\u094D\u200Dष ताज़ा'])('takes %j', (text) => {
    expect(parse(text)).toMatchObject({ ok: true });
  });

  it.each(['\u200C\u200C\u200C', 'sale\u202Enow', 'sale\u200Bnow', 'sale\u0007now'])(
    'refuses %j',
    (text) => {
      expect(parse(text)).toMatchObject({ ok: false });
    },
  );
});
