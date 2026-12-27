import { AUSPOST_API_PREFIX, AUSPOST_API_URLS } from '../../couriers/courier-apis';
import type { ConnectionProbe } from '../connection-probe';
import type { ConnectionService } from '../connection-service';
import { jsonObject, ownValue } from './unknown-record';

/** A colon would split the user name from the password (Basic auth), so none gets in. */
const SECRET = /^[A-Za-z0-9._~+/-]{8,200}$/;
/** "CUSTOMER_NOT_FOUND" and "ACCOUNT_NOT_FOUND" of the accounts call (developers.auspost.com.au). */
const UNKNOWN_ACCOUNT = new Set(['41001', '41002']);

const errorCodes = (text: string): readonly string[] => {
  const { errors } = jsonObject(text);
  return Array.isArray(errors)
    ? errors.map((one: { readonly code?: unknown } | null) => String(one?.code))
    : [];
};

/** Reads the account itself, on the host the Market's file names (testbed or production). */
const probe: ConnectionProbe = async (values, ask, _marketId, { market }) => {
  const environment = market.shipping?.auspost?.environment;
  if (environment === undefined) return 'no-answer';
  const account = values['account-number']!;
  const basic = Buffer.from(`${values['api-key']!}:${values['api-password']!}`).toString('base64');
  const answer = await ask({
    url: `${AUSPOST_API_URLS[environment]}${AUSPOST_API_PREFIX}/accounts/${encodeURIComponent(account)}`,
    headers: {
      accept: 'application/json',
      authorization: `Basic ${basic}`,
      'account-number': account,
    },
  });
  if (answer === null) return 'no-answer';
  if (answer.status === 401 || answer.status === 403) return 'refused';
  if (answer.status === 200) {
    return jsonObject(answer.text).account_number === undefined ? 'no-answer' : 'working';
  }
  return errorCodes(answer.text).some((code) => UNKNOWN_ACCOUNT.has(code))
    ? 'refused'
    : 'no-answer';
};

/**
 * Australia Post: API key, password and account number. High risk: the live ones lodge parcels that
 * are invoiced, and read buyers' addresses.
 */
export const AUSPOST_CONNECTION: ConnectionService = {
  code: 'auspost',
  scope: 'market',
  fields: [
    { code: 'api-key', kind: 'secret', pattern: SECRET },
    { code: 'api-password', kind: 'password', pattern: SECRET },
    { code: 'account-number', kind: 'identifier', pattern: /^[A-Za-z0-9]{6,20}$/ },
  ],
  usedIn: ({ shipping }) => shipping?.auspost !== undefined,
  highRisk: true,
  serverValues: ({ auspost }, marketId) => {
    const apiKey = ownValue(auspost.apiKeys, marketId);
    const apiPassword = ownValue(auspost.apiPasswords, marketId);
    const accountNumber = ownValue(auspost.accountNumbers, marketId);
    return apiKey === undefined || apiPassword === undefined || accountNumber === undefined
      ? null
      : { 'api-key': apiKey, 'api-password': apiPassword, 'account-number': accountNumber };
  },
  probe,
};
