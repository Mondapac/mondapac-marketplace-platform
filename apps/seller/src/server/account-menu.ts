import 'server-only';
import { THEME_COOKIE, themeChoice } from '@mondapac/ui';
import { cookies } from 'next/headers';
import { languageChoice, readPanelLanguage } from '../i18n/panel-language.ts';
import type { SellerSession } from './session.ts';

/** What the account menu shows, on every page of the panel. */
export async function accountMenuOf(session: SellerSession) {
  // A preview shows its own language whatever is chosen here, so there is nothing to choose.
  const language = (await readPanelLanguage()).preview
    ? null
    : await languageChoice(session.locale);
  return {
    name: session.displayName,
    email: session.email,
    theme: themeChoice((await cookies()).get(THEME_COOKIE)?.value),
    language,
    security: session.sellerAccessState !== 'rejected',
    csrfToken: session.csrfToken,
  };
}
