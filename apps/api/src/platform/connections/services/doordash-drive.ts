import { randomBytes } from 'node:crypto';
import { buildDoorDashJwt, DOORDASH_API_URL } from '../../couriers/courier-apis';
import type { ConnectionProbe } from '../connection-probe';
import type { ConnectionService } from '../connection-service';
import { ownValue, probeByUnknownRecord, UNKNOWN_RECORD } from './unknown-record';

const ID = /^[A-Za-z0-9_-]{8,100}$/;

/** Asks for a delivery that does not exist, with a token signed like every call. */
const probe: ConnectionProbe = async (values, ask, _marketId, { now }) => {
  const request = (signingSecret: string) => {
    const { jwt } = buildDoorDashJwt(
      { developerId: values['developer-id']!, keyId: values['key-id']!, signingSecret },
      Math.floor(now.epochMilliseconds / 1000),
    );
    return {
      url: `${DOORDASH_API_URL}/drive/v2/deliveries/${UNKNOWN_RECORD}`,
      headers: { accept: 'application/json', authorization: `Bearer ${jwt}` },
    };
  };
  return probeByUnknownRecord(
    ask,
    request(values['signing-secret']!),
    request(randomBytes(32).toString('base64url')),
  );
};

/**
 * DoorDash Drive: the developer id, the key id and the key's signing secret. High risk: they book
 * couriers and read buyers' addresses.
 */
export const DOORDASH_DRIVE_CONNECTION: ConnectionService = {
  code: 'doordash-drive',
  scope: 'market',
  fields: [
    { code: 'developer-id', kind: 'identifier', pattern: ID },
    { code: 'key-id', kind: 'identifier', pattern: ID },
    { code: 'signing-secret', kind: 'secret', pattern: /^[A-Za-z0-9_-]{24,200}$/ },
  ],
  // The secret is the signing key once decoded, and decoding is lenient: a cut or mis-pasted value
  // would give another key, so it must encode back to exactly itself.
  check: (values) => {
    const secret = values['signing-secret']!;
    return Buffer.from(secret, 'base64url').toString('base64url') === secret
      ? []
      : [{ path: 'signing-secret', code: 'format' }];
  },
  usedIn: ({ shipping }) => shipping?.doordashDrive !== undefined,
  highRisk: true,
  serverValues: ({ doordashDrive }, marketId) => {
    const developerId = ownValue(doordashDrive.developerIds, marketId);
    const keyId = ownValue(doordashDrive.keyIds, marketId);
    const signingSecret = ownValue(doordashDrive.signingSecrets, marketId);
    return developerId === undefined || keyId === undefined || signingSecret === undefined
      ? null
      : { 'developer-id': developerId, 'key-id': keyId, 'signing-secret': signingSecret };
  },
  probe,
};
