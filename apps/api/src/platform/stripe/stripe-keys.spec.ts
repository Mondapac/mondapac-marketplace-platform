import { ConnectionValues } from '../connections/connection-values';
import { stripeKeysFrom } from './stripe-keys';

const PMC = 'pmc_unit0123456789';
const set = (secret: string, publishable: string) =>
  new ConnectionValues({
    'secret-key': secret,
    'publishable-key': publishable,
    'payment-method-configuration': PMC,
  });
const keys = (values: ConnectionValues, stripeLiveMode: boolean) =>
  stripeKeysFrom(
    { siteStateOf: () => ({ source: 'server', revision: '1', values, overlap: null }) },
    { stripeLiveMode },
  );

describe('the Stripe keys and the mode of the server', () => {
  const test = () => set('sk_test_unit0123', 'pk_test_unit0123');
  const live = () => set('rk_live_unit0123', 'pk_live_unit0123');

  it.each([
    ['test', test, false],
    ['live', live, true],
  ])('uses a %s set on a server of that mode', (_name, values, mode) => {
    const found = keys(values(), mode);
    expect(found.secretKey()).toBe(values().get('secret-key'));
    expect(found.paymentMethodConfiguration()).toBe(PMC);
    expect(found.browserKeys()).toMatchObject({ state: 'ready', paymentMethodConfiguration: PMC });
  });

  it.each([
    ['a test set on a live server', test, true],
    ['a live set on a test server', live, false],
  ])('counts %s as taken away', (_name, values, mode) => {
    const found = keys(values(), mode);
    expect(found.secretKey()).toBeNull();
    expect(found.paymentMethodConfiguration()).toBeNull();
    expect(found.browserKeys()).toEqual({ state: 'off' });
  });

  it("gives the browser nothing when only the browser's half is of the other mode", () => {
    expect(keys(set('sk_live_unit0123', 'pk_test_unit0123'), true).browserKeys()).toEqual({
      state: 'off',
    });
  });
});
