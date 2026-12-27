import { createHmac } from 'node:crypto';

// The addresses of the couriers and what signs a DoorDash call: used by shipping's adapters and by the
// tests of the Connections page (ADR-0080), so a key is tested where it is used. Fixed in code, never
// from configuration.

/** Uber's OAuth token endpoint and API root (Direct API docs). */
export const UBER_AUTH_URL = 'https://auth.uber.com/oauth/v2/token';
export const UBER_API_URL = 'https://api.uber.com/v1/customers';
export const UBER_SCOPE = 'eats.deliveries';

/** DoorDash's API host (developer.doordash.com). */
export const DOORDASH_API_URL = 'https://openapi.doordash.com';

export type Zoom2uEnvironment = 'sandbox' | 'production';
/**
 * Zoom2u's API hosts (developer.zoom2u.com). Zoom2u documents ONE host: a key used for testing marks
 * its bookings TEST (not shown to couriers, not invoiced) until "Go Live" is pressed in the Zoom2u
 * account. Both environments therefore name that host today; the table is where a separate sandbox
 * host goes if Zoom2u publishes one.
 */
export const ZOOM2U_API_URLS: Readonly<Record<Zoom2uEnvironment, string>> = Object.freeze({
  production: 'https://api.zoom2u.com',
  sandbox: 'https://api.zoom2u.com',
});
/** The path every Zoom2u call lives under. */
export const ZOOM2U_API_PREFIX = '/api/v1/delivery';

export type AusPostEnvironment = 'testbed' | 'production';
/**
 * Australia Post's Shipping and Tracking API hosts (developers.auspost.com.au). The testbed host is
 * the documented one for integration work: shipments made there are never lodged or invoiced.
 */
export const AUSPOST_API_URLS: Readonly<Record<AusPostEnvironment, string>> = Object.freeze({
  production: 'https://digitalapi.auspost.com.au',
  testbed: 'https://digitalapi.auspost.com.au/test',
});
/** The path every Shipping and Tracking call lives under. */
export const AUSPOST_API_PREFIX = '/shipping/v1';

/** A DoorDash token lives this long (DoorDash allows up to 1800 s). */
export const JWT_LIFETIME_SECONDS = 300;

const b64url = (value: string): string => Buffer.from(value).toString('base64url');

/**
 * DoorDash's per-request JWT: HS256, header `dd-ver: DD-JWT-V1`, claims `aud: doordash`, the
 * developer id (`iss`), the key id (`kid`), `iat` and `exp`. Built from the given instant (the
 * injected Clock's), signed with the base64url-decoded secret.
 */
export function buildDoorDashJwt(
  credentials: {
    readonly developerId: string;
    readonly keyId: string;
    readonly signingSecret: string;
  },
  nowSeconds: number,
): { readonly jwt: string; readonly expiresAtSeconds: number } {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT', 'dd-ver': 'DD-JWT-V1' }));
  const expiresAtSeconds = nowSeconds + JWT_LIFETIME_SECONDS;
  const claims = b64url(
    JSON.stringify({
      aud: 'doordash',
      iss: credentials.developerId,
      kid: credentials.keyId,
      iat: nowSeconds,
      exp: expiresAtSeconds,
    }),
  );
  const signature = createHmac('sha256', Buffer.from(credentials.signingSecret, 'base64url'))
    .update(`${header}.${claims}`)
    .digest('base64url');
  return { jwt: `${header}.${claims}.${signature}`, expiresAtSeconds };
}
