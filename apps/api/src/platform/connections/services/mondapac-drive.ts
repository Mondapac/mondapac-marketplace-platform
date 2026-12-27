import type { ConnectionProbe } from '../connection-probe';
import type { ConnectionService } from '../connection-service';
import { ownValue, probeByUnknownRecord, UNKNOWN_RECORD } from './unknown-record';

const SECRET = /^[A-Za-z0-9_-]{24,200}$/;

/** Asks Drive, at the address in the Market's file, for a delivery that does not exist. */
const probe: ConnectionProbe = async (values, ask, marketId, { market }) => {
  const baseUrl = market.shipping?.realTimeCarrier?.baseUrl;
  if (baseUrl === undefined) return 'no-answer';
  const request = (apiKey: string) => ({
    url: `${baseUrl.replace(/\/+$/, '')}/delivery/deliveries/${UNKNOWN_RECORD}`,
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${apiKey}`,
      'x-market-id': marketId,
    },
  });
  return probeByUnknownRecord(ask, request(values['api-key']!), request('not-a-key'));
};

/**
 * Mondapac Drive: the merchant's API key and the secret Drive signs its events with. High risk: the
 * key books couriers and reads buyers' addresses.
 */
export const MONDAPAC_DRIVE_CONNECTION: ConnectionService = {
  code: 'mondapac-drive',
  scope: 'market',
  fields: [
    { code: 'api-key', kind: 'secret', pattern: SECRET },
    { code: 'webhook-secret', kind: 'secret', pattern: SECRET, webhook: true },
  ],
  check: (values) =>
    values['webhook-secret'] === values['api-key']
      ? [{ path: 'webhook-secret', code: 'same-as-key' }]
      : [],
  usedIn: ({ shipping }) => shipping?.realTimeCarrier !== undefined,
  highRisk: true,
  serverValues: ({ mondapacDrive }, marketId) => {
    const apiKey = ownValue(mondapacDrive.apiKeys, marketId);
    const webhookSecret = ownValue(mondapacDrive.webhookSecrets, marketId);
    return apiKey === undefined || webhookSecret === undefined
      ? null
      : { 'api-key': apiKey, 'webhook-secret': webhookSecret };
  },
  probe,
};
