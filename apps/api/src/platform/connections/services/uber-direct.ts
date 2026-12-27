import { UBER_API_URL, UBER_AUTH_URL, UBER_SCOPE } from '../../couriers/courier-apis';
import type { ConnectionProbe } from '../connection-probe';
import type { ConnectionService } from '../connection-service';
import { jsonObject, ownValue } from './unknown-record';

const ID = /^[A-Za-z0-9_-]{8,100}$/;
const SECRET = /^[A-Za-z0-9_-]{24,200}$/;
/** What Uber's token endpoint answers about the client itself (RFC 6749 section 5.2). */
const CLIENT_ERRORS: readonly unknown[] = [
  'invalid_client',
  'unauthorized_client',
  'invalid_scope',
  'access_denied',
];

/**
 * Gets a token with the client's credentials, then asks for a delivery that does not exist under the
 * customer id: Uber answers which of the two it does not know. The token is dropped at once.
 */
const probe: ConnectionProbe = async (values, ask) => {
  const granted = await ask({
    url: UBER_AUTH_URL,
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      client_id: values['client-id']!,
      client_secret: values['client-secret']!,
      grant_type: 'client_credentials',
      scope: UBER_SCOPE,
    }).toString(),
  });
  if (granted === null) return 'no-answer';
  const { access_token: token, error } = jsonObject(granted.text);
  if (granted.status === 401 || granted.status === 403 || CLIENT_ERRORS.includes(error)) {
    return 'refused';
  }
  if (granted.status !== 200 || typeof token !== 'string') return 'no-answer';
  if (!/^[\x21-\x7e]{8,4096}$/.test(token)) return 'no-answer';
  const answer = await ask({
    url: `${UBER_API_URL}/${encodeURIComponent(values['customer-id']!)}/deliveries/del_unknown`,
    headers: { accept: 'application/json', authorization: `Bearer ${token}` },
  });
  if (answer === null) return 'no-answer';
  if (answer.status === 401 || answer.status === 403) return 'refused';
  const { code } = jsonObject(answer.text);
  if (code === 'customer_not_found') return 'refused';
  return answer.status === 404 && code === 'delivery_not_found' ? 'working' : 'no-answer';
};

/**
 * Uber Direct: the customer id, the OAuth client and the secret Uber signs its events with. High risk:
 * they book couriers and read buyers' addresses. The server may lack the signing secret; the fleet
 * then works without Uber's events.
 */
export const UBER_DIRECT_CONNECTION: ConnectionService = {
  code: 'uber-direct',
  scope: 'market',
  fields: [
    { code: 'customer-id', kind: 'identifier', pattern: ID },
    { code: 'client-id', kind: 'identifier', pattern: ID },
    { code: 'client-secret', kind: 'secret', pattern: SECRET },
    { code: 'webhook-secret', kind: 'secret', pattern: SECRET, webhook: true },
  ],
  check: (values) =>
    values['webhook-secret'] === values['client-secret']
      ? [{ path: 'webhook-secret', code: 'same-as-key' }]
      : [],
  usedIn: ({ shipping }) => shipping?.uberDirect !== undefined,
  highRisk: true,
  serverValues: ({ uberDirect }, marketId) => {
    const customerId = ownValue(uberDirect.customerIds, marketId);
    const clientId = ownValue(uberDirect.clientIds, marketId);
    const clientSecret = ownValue(uberDirect.clientSecrets, marketId);
    const webhookSecret = ownValue(uberDirect.webhookSecrets, marketId);
    if (customerId === undefined || clientId === undefined || clientSecret === undefined) {
      return null;
    }
    return {
      'customer-id': customerId,
      'client-id': clientId,
      'client-secret': clientSecret,
      ...(webhookSecret === undefined ? {} : { 'webhook-secret': webhookSecret }),
    };
  },
  probe,
};
