import type { ConnectionProbe } from '../connection-probe';
import type { ConnectionService } from '../connection-service';
import { isLiveStripeKey } from '../../config/stripe-mode';
import { jsonObject, ownValue } from './unknown-record';

const STRIPE_API = 'https://api.stripe.com/v1';

/**
 * Asks Stripe whose key it is, and compares the account with the one this server is set to; then
 * whether the payment method configuration is one of that account, of the mode of the key, and in use. Both only
 * read. A test cannot say whose the publishable key is: Stripe answers that to a browser only.
 */
const probe: ConnectionProbe = async (values, ask, _marketId, { stripeAccountId }) => {
  const headers = { authorization: `Bearer ${values['secret-key']!}` };
  const account = await ask({ url: `${STRIPE_API}/account`, headers });
  if (account?.status === 401) return 'refused';
  const { object, id } = jsonObject(account?.text ?? '');
  if (account?.status !== 200 || object !== 'account' || typeof id !== 'string') return 'no-answer';
  if (stripeAccountId !== null && id !== stripeAccountId) return 'refused';
  // The server's own set may lack it; ordering then starts no card payment.
  const configuration = values['payment-method-configuration'];
  if (configuration === undefined) return 'working';
  const url = `${STRIPE_API}/payment_method_configurations/${encodeURIComponent(configuration)}`;
  const answer = await ask({ url, headers });
  if (answer?.status === 404) return 'refused';
  const found = jsonObject(answer?.text ?? '');
  if (answer?.status !== 200 || found.id !== configuration) return 'no-answer';
  return found.active === true && found.livemode === isLiveStripeKey(values['secret-key']!)
    ? 'working'
    : 'refused';
};

/**
 * Stripe. The patterns take no live key, so no set of the panel can move real money and none is high
 * risk: a server in live mode has its keys from its environment only (ADR-0086), until the panel asks a second
 * admin and a wait of 72 hours for them (FE-20261227-connections-stripe-live-keys). A restricted key (`rk_test_`) is not taken either: checkout and
 * refunds need the secret key, and only that one says whose account it is.
 */
export const STRIPE_CONNECTION: ConnectionService = {
  code: 'stripe',
  scope: 'site',
  fields: [
    { code: 'secret-key', kind: 'secret', pattern: /^sk_test_[A-Za-z0-9]{8,200}$/ },
    { code: 'publishable-key', kind: 'public', pattern: /^pk_test_[A-Za-z0-9]{8,200}$/ },
    { code: 'payment-method-configuration', kind: 'public', pattern: /^pmc_[A-Za-z0-9]{8,64}$/ },
  ],
  highRisk: () => false,
  serverValues: ({ stripeSecretKey, stripePublishableKey, stripePaymentMethodConfiguration }) =>
    stripeSecretKey === null
      ? null
      : {
          'secret-key': stripeSecretKey,
          ...(stripePublishableKey === null ? {} : { 'publishable-key': stripePublishableKey }),
          ...(stripePaymentMethodConfiguration === null
            ? {}
            : { 'payment-method-configuration': stripePaymentMethodConfiguration }),
        },
  canSave: ({ nodeEnv, nodeEnvExplicit, stripeAccountId }) =>
    stripeAccountId !== null || (nodeEnvExplicit && nodeEnv !== 'production'),
  serverOnly: ({ stripeLiveMode }) => stripeLiveMode,
  mustAnswer: true,
  probe,
};

const SIGNING_SECRET = /^whsec_[A-Za-z0-9+/=_-]{16,200}$/;

/**
 * The secrets Stripe signs its events with, one endpoint of each kind per Market: the platform's own
 * events, and those of the sellers' accounts (Connect). Two values, because the secret is what tells the
 * two endpoints apart. Not tested: nothing at Stripe says what a signing secret is.
 */
export const STRIPE_WEBHOOKS_CONNECTION: ConnectionService = {
  code: 'stripe-webhooks',
  scope: 'market',
  fields: [
    { code: 'platform-secret', kind: 'secret', pattern: SIGNING_SECRET, webhook: true },
    { code: 'connect-secret', kind: 'secret', pattern: SIGNING_SECRET, webhook: true },
  ],
  highRisk: () => false,
  // A signing secret does not say its mode, and one of live mode confirms real payments.
  serverOnly: ({ stripeLiveMode }) => stripeLiveMode,
  serverValues: ({ stripeWebhookSecrets, stripeConnectWebhookSecrets }, marketId) => {
    const platform = ownValue(stripeWebhookSecrets, marketId);
    const connect = ownValue(stripeConnectWebhookSecrets, marketId);
    if (platform === undefined && connect === undefined) return null;
    return {
      ...(platform === undefined ? {} : { 'platform-secret': platform }),
      ...(connect === undefined ? {} : { 'connect-secret': connect }),
    };
  },
};
