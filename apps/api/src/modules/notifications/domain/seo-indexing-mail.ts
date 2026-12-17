// The mail to the senior admins when the Market's search-engine indexing switch changes (SEO
// settings phase 3). Plain text: the new value, the Market id and the settings version. No person,
// no address and no link; the SEO tab's history names who changed it. The text lives in
// `message-templates.ts`.

import { renderTemplate } from './message-templates';
import type { ComposedMail } from './order-mail';

const SUMMARY: Readonly<Record<'on' | 'off', string>> = {
  on: 'An admin let search engines such as Google list the buyer site. It takes effect only where the server allows listing and the site shows no sample data.',
  off: 'An admin asked search engines to stop listing the buyer site. Pages already listed drop out over the next days or weeks.',
};

/** The mail for one change of the switch; the same text for every recipient. */
export function seoIndexingChangedMail(input: {
  readonly indexing: 'on' | 'off';
  readonly version: number;
  readonly marketId: string;
  readonly locale?: string;
}): ComposedMail {
  return renderTemplate('seo-indexing-changed', input.locale ?? 'en', {
    state: input.indexing,
    summary: SUMMARY[input.indexing],
    marketId: input.marketId,
    version: String(input.version),
  });
}
