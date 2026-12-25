'use server';

import { unsubscribe, type LinkAnswer } from './unsubscribe-source.ts';

// The button of the unsubscribe page. Next.js refuses a server action whose Origin is not this
// host; the form posts without JavaScript too. The token is never logged.

export async function unsubscribeByLink(
  _previous: LinkAnswer | null,
  form: FormData,
): Promise<LinkAnswer> {
  return unsubscribe(form.get('token'));
}
