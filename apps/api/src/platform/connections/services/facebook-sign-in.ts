import type { ConnectionProbe } from '../connection-probe';
import type { ConnectionService } from '../connection-service';
import { parsedRecord } from './parsed-record';

/** Facebook's token endpoint, in the version the sign-in itself uses; fixed in code. */
const TOKEN_URL = 'https://graph.facebook.com/v26.0/oauth/access_token';
/** The error codes of an app id that is not one, and of a secret that is not the app's. */
const UNKNOWN_APP = 101;
/** Also Facebook's code for "something went wrong": it counts only with words about the secret. */
const GENERAL = 1;

/**
 * Asks for an app access token (client credentials), which Facebook gives only for the right pair.
 * The token is dropped with the answer; it opens no person's data.
 */
const probe: ConnectionProbe = async (values, ask) => {
  const query = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: values['app-id']!,
    client_secret: values['app-secret']!,
  });
  const answer = await ask({
    url: `${TOKEN_URL}?${query.toString()}`,
    headers: { accept: 'application/json' },
  });
  if (answer === null) return 'no-answer';
  const body = parsedRecord(answer.text);
  if (answer.status === 200) {
    return typeof body?.access_token === 'string' && body.access_token !== ''
      ? 'working'
      : 'no-answer';
  }
  if (typeof body?.error !== 'object' || body.error === null) return 'no-answer';
  const { code, message } = body.error as { code?: unknown; message?: unknown };
  const aboutSecret = typeof message === 'string' && /client secret/i.test(message);
  return code === UNKNOWN_APP || (code === GENERAL && aboutSecret) ? 'refused' : 'no-answer';
};

/**
 * The Facebook app of buyer sign-in, one for the whole site. Facebook gives each app its own number for
 * a person, so another app id breaks the sign-in of every buyer who connected Facebook before; the
 * panel warns about it.
 */
export const FACEBOOK_SIGN_IN_CONNECTION: ConnectionService = {
  code: 'facebook-sign-in',
  scope: 'site',
  fields: [
    { code: 'app-id', kind: 'public', pattern: /^[0-9]{5,30}$/ },
    { code: 'app-secret', kind: 'secret', pattern: /^[0-9a-f]{32,64}$/ },
  ],
  highRisk: () => false,
  serverValues: ({ facebookSignIn }) =>
    facebookSignIn === null
      ? null
      : { 'app-id': facebookSignIn.clientId, 'app-secret': facebookSignIn.clientSecret },
  callbackAddress: ({ identity }) => identity.socialSignIn?.facebook?.redirectUri ?? null,
  probe,
};
