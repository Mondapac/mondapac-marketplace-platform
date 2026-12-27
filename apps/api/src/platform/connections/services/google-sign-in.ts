import type { ConnectionProbe } from '../connection-probe';
import type { ConnectionService } from '../connection-service';
import { parsedRecord } from './parsed-record';

/** Google's token endpoint, the one the sign-in itself uses; fixed in code. */
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** No refresh token of Google has this form, so the request can never give access to anything. */
const NOT_A_TOKEN = 'mondapac-connection-test';

/**
 * Presents the client with a refresh token that does not exist. Google authenticates the client first
 * (RFC 6749, 5.2): `invalid_client` is about the client id or its secret, `invalid_grant` means that
 * both were accepted and only the token was not.
 */
const probe: ConnectionProbe = async (values, ask) => {
  const answer = await ask({
    url: TOKEN_URL,
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: NOT_A_TOKEN,
      client_id: values['client-id']!,
      client_secret: values['client-secret']!,
    }).toString(),
  });
  const error = answer === null ? undefined : parsedRecord(answer.text)?.error;
  if (error === 'invalid_client' || error === 'deleted_client') return 'refused';
  return error === 'invalid_grant' ? 'working' : 'no-answer';
};

/**
 * The Google OAuth client ("Web application") of buyer sign-in, one for the whole site. The secret
 * alone reads nothing: a sign-in also needs a code sent to the registered redirect address.
 */
export const GOOGLE_SIGN_IN_CONNECTION: ConnectionService = {
  code: 'google-sign-in',
  scope: 'site',
  fields: [
    {
      code: 'client-id',
      kind: 'public',
      pattern: /^[0-9]+(?:-[a-z0-9]+)?\.apps\.googleusercontent\.com$/,
    },
    { code: 'client-secret', kind: 'secret', pattern: /^[A-Za-z0-9_-]{20,200}$/ },
  ],
  highRisk: () => false,
  serverValues: ({ googleSignIn }) =>
    googleSignIn === null
      ? null
      : { 'client-id': googleSignIn.clientId, 'client-secret': googleSignIn.clientSecret },
  callbackAddress: ({ identity }) => identity.socialSignIn?.google?.redirectUri ?? null,
  probe,
};
