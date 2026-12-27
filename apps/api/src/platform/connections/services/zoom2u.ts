import { ZOOM2U_API_PREFIX, ZOOM2U_API_URLS } from '../../couriers/courier-apis';
import type { ConnectionProbe } from '../connection-probe';
import type { ConnectionService } from '../connection-service';
import { ownValue, probeByUnknownRecord } from './unknown-record';

/** Asks for the status of a booking that does not exist. */
const probe: ConnectionProbe = async (values, ask) => {
  const request = (apiKey: string) => ({
    // One host for test and live bookings.
    url: `${ZOOM2U_API_URLS.production}${ZOOM2U_API_PREFIX}/status/T00000000000000`,
    headers: { accept: 'application/json', authorization: `Bearer ${apiKey}` },
  });
  return probeByUnknownRecord(ask, request(values['api-key']!), request('not-a-key'));
};

/**
 * Zoom2u: one API key. High risk: a test and a live key look the same, and a live one books couriers
 * and reads buyers' addresses.
 */
export const ZOOM2U_CONNECTION: ConnectionService = {
  code: 'zoom2u',
  scope: 'market',
  fields: [{ code: 'api-key', kind: 'secret', pattern: /^[A-Za-z0-9._~+/-]{20,500}$/ }],
  usedIn: ({ shipping }) => shipping?.zoom2u !== undefined,
  highRisk: true,
  serverValues: ({ zoom2u }, marketId) => {
    const apiKey = ownValue(zoom2u.apiKeys, marketId);
    return apiKey === undefined ? null : { 'api-key': apiKey };
  },
  probe,
};
