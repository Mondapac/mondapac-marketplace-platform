import 'server-only';
import { panelConfig } from './config.ts';
import { serverGet } from './server-fetch.ts';

/**
 * The support address a sign-in page shows: the one an admin set (public read route of the API),
 * else the `PANEL_SUPPORT_EMAIL` value when the API is unreachable or holds none.
 */
export async function supportEmail(): Promise<string> {
  const answer = await serverGet<{ email: string | null }>('notifications/support-contact', {
    anonymous: true,
    // The page around it does not wait for a slow answer: the configured address stands in.
    timeoutMs: 1_500,
  });
  if (answer.kind === 'ok' && typeof answer.body.email === 'string' && answer.body.email !== '') {
    return answer.body.email;
  }
  return panelConfig().supportEmail;
}
