import { Temporal } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_IDS, testAppConfig } from '../../../../test/support/test-config';
import type { MarketConfig } from '../../market-config/market-config';
import type { ConnectionRequest } from '../connection-probe';
import { connectionHints, connectionIssues, overlapIssues } from '../connection-service';
import { STRIPE_CONNECTION, STRIPE_WEBHOOKS_CONNECTION } from './stripe';

// Stripe on the Connections page: test mode only, keys of our own account only. Every key here is
// invented and nothing reaches a network.

const KEY = 'sk_test_canary0123456789';
const PMC = 'pmc_canary0123456789';
const SET = {
  ...{ 'secret-key': KEY, 'publishable-key': 'pk_test_canary0123456789' },
  'payment-method-configuration': PMC,
};
const OURS = 'acct_canaryOurs01';
const [PLATFORM, CONNECT, NEXT] = ['a', 'b', 'c'].map((one) => `whsec_canary_${one.repeat(24)}`);
const HOOKS = { 'platform-secret': PLATFORM!, 'connect-secret': CONNECT! };

interface ProbeCase {
  readonly values: Readonly<Record<string, string>>;
  readonly stripeAccountId: string | null;
}
type Answer = { readonly status: number; readonly text: string } | null;
const answer = (status: number, body: object = {}): Answer => ({
  status,
  text: JSON.stringify(body),
});
const account = (id = OURS) => answer(200, { object: 'account', id });
const configuration = (more: object = {}) =>
  answer(200, { id: PMC, active: true, livemode: false, ...more });

describe.each(TEST_MARKET_IDS)('Stripe in market %s', (code) => {
  const { marketId } = testMarketContext(code, 'default');
  let asked: ConnectionRequest[];
  const probe = (
    answers: Answer[],
    { values, stripeAccountId = OURS }: Partial<ProbeCase> = {},
  ) => {
    asked = [];
    return STRIPE_CONNECTION.probe!(
      values ?? SET,
      (request) => {
        asked.push(request);
        return Promise.resolve(answers.shift() ?? null);
      },
      marketId,
      {
        market: {} as MarketConfig,
        now: Temporal.Instant.from('2026-12-27T01:00:00Z'),
        stripeAccountId,
        mailSes: null,
      },
    );
  };

  it('takes a whole set of test-mode values and no live or restricted key', () => {
    expect(connectionIssues(STRIPE_CONNECTION, SET)).toEqual([]);
    for (const [path, value] of [
      ['secret-key', 'sk_live_canary0123456789'],
      ['secret-key', 'rk_live_canary0123456789'],
      ['secret-key', 'rk_test_canary0123456789'],
      ['secret-key', 'pk_test_canary0123456789'],
      ['secret-key', `${KEY}\nsk_live_canary0123456789`],
      ['publishable-key', 'pk_live_canary0123456789'],
      ['publishable-key', KEY],
      ['payment-method-configuration', 'pm_canary0123456789'],
    ] as const) {
      expect(connectionIssues(STRIPE_CONNECTION, { ...SET, [path]: value })).toEqual([
        { path, code: 'format' },
      ]);
    }
  });

  it('shows the values that every browser gets, and only the end of the secret key', () => {
    const kinds = STRIPE_CONNECTION.fields.map(({ code: field, kind }) => [field, kind]);
    expect(kinds).toEqual([
      ['secret-key', 'secret'],
      ['publishable-key', 'public'],
      ['payment-method-configuration', 'public'],
    ]);
    expect(connectionHints(STRIPE_CONNECTION, SET)['secret-key']).toBe('6789');
  });

  it('asks whose the key is, then for the configuration, and only reads', async () => {
    expect(await probe([account(), configuration()])).toBe('working');
    expect(asked).toEqual([
      {
        url: 'https://api.stripe.com/v1/account',
        headers: { authorization: `Bearer ${KEY}` },
      },
      {
        url: `https://api.stripe.com/v1/payment_method_configurations/${PMC}`,
        headers: { authorization: `Bearer ${KEY}` },
      },
    ]);
  });

  it('refuses a key of another account before it asks anything else', async () => {
    expect(await probe([account('acct_canaryOther1'), configuration()])).toBe('refused');
    expect(asked).toHaveLength(1);
    // A server that is told no account cannot compare; whether it may save is another rule.
    const open = { stripeAccountId: null };
    expect(await probe([account('acct_canaryOther1'), configuration()], open)).toBe('working');
  });

  it.each([
    ['a key Stripe does not know', [answer(401)], 'refused'],
    ['a configuration of another account', [account(), answer(404)], 'refused'],
    [
      'a configuration that is not in use',
      [account(), configuration({ active: false })],
      'refused',
    ],
    ['a live configuration', [account(), configuration({ livemode: true })], 'refused'],
    ['no answer', [null], 'no-answer'],
    ['a key that may not read the account', [answer(403)], 'no-answer'],
    ['a fault', [answer(500)], 'no-answer'],
    ['another answer', [answer(200, { object: 'list' })], 'no-answer'],
    ['no answer about the configuration', [account(), null], 'no-answer'],
    ['another configuration', [account(), configuration({ id: 'pmc_other' })], 'no-answer'],
  ] as const)('reads %s', async (_name, answers, outcome) => {
    expect(await probe([...answers])).toBe(outcome);
  });

  it("tests a live server's own keys against a live configuration", async () => {
    const values = { ...SET, 'secret-key': 'rk_live_canary0123456789' };
    const live = configuration({ livemode: true });
    expect(await probe([account(), live], { values })).toBe('working');
    expect(await probe([account(), configuration()], { values })).toBe('refused');
  });

  it('must have its own yes, and a production server must know its account', () => {
    const config = testAppConfig();
    const production = { ...config, nodeEnv: 'production' as const };
    expect(STRIPE_CONNECTION.mustAnswer).toBe(true);
    expect(STRIPE_CONNECTION.canSave!(production)).toBe(false);
    expect(STRIPE_CONNECTION.canSave!({ ...production, stripeAccountId: OURS })).toBe(true);
    // An environment nobody named may be production.
    expect(STRIPE_CONNECTION.canSave!({ ...config, nodeEnvExplicit: false })).toBe(false);
    expect(STRIPE_CONNECTION.canSave!(config)).toBe(true);
  });

  it("gives the server's own values, without those it lacks", async () => {
    const config = testAppConfig();
    expect(STRIPE_CONNECTION.serverValues(config, marketId)).toBeNull();
    const keyOnly = STRIPE_CONNECTION.serverValues({ ...config, stripeSecretKey: KEY }, marketId)!;
    expect(keyOnly).toEqual({ 'secret-key': KEY });
    expect(await probe([account()], { values: keyOnly })).toBe('working');
    expect(
      STRIPE_CONNECTION.serverValues(
        {
          ...{ ...config, stripeSecretKey: KEY, stripePublishableKey: SET['publishable-key'] },
          stripePaymentMethodConfiguration: PMC,
        },
        marketId,
      ),
    ).toEqual(SET);
  });

  it('keeps the two webhook secrets apart, also from the ones of the day before', () => {
    const service = STRIPE_WEBHOOKS_CONNECTION;
    expect(connectionIssues(service, HOOKS)).toEqual([]);
    expect(connectionIssues(service, { ...HOOKS, 'connect-secret': PLATFORM! })).toEqual([
      { path: 'platform-secret', code: 'same-as-key' },
    ]);
    expect(overlapIssues(service, { ...HOOKS, 'platform-secret': NEXT! }, HOOKS)).toEqual([]);
    // Swapped: for a day an event of a seller's account would read as one of our own.
    const swapped = { 'platform-secret': CONNECT!, 'connect-secret': PLATFORM! };
    expect(overlapIssues(service, swapped, HOOKS)).toMatchObject([{ code: 'counts-already' }]);
  });

  it("gives each Market its server's webhook secrets", () => {
    const config = testAppConfig();
    const of = (platform: object, connect: object) =>
      STRIPE_WEBHOOKS_CONNECTION.serverValues(
        {
          ...{ ...config, stripeWebhookSecrets: { ...platform } },
          stripeConnectWebhookSecrets: { ...connect },
        },
        marketId,
      );
    expect(of({}, {})).toBeNull();
    expect(of({ XX: PLATFORM }, {})).toBeNull();
    expect(of({ [code]: PLATFORM }, {})).toEqual({ 'platform-secret': PLATFORM });
    expect(of({ [code]: PLATFORM }, { [code]: CONNECT })).toEqual(HOOKS);
  });
});
