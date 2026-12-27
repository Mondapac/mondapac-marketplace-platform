import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { SellerTermsPage } from '../../src/seller-terms/seller-terms-page.tsx';
import { TermsNoticeBanner } from '../../src/seller-terms/terms-notice-banner.tsx';
import type { TermsAsked } from '../../src/seller-terms/types.ts';
import type { SellerTermsText } from '../../src/setup/seller-terms.ts';

const asked: TermsAsked = {
  state: 'asked',
  versionNo: 4,
  dueAt: '2027-01-31T14:00:00Z',
  timeZone: 'Australia/Brisbane',
  stops: true,
};
const now = Date.parse('2027-01-10T00:00:00Z');
const words = (text: string) => ({ type: 'paragraph' as const, spans: [{ text, href: null }] });
const terms: SellerTermsText = {
  versionNo: 4,
  blocks: [
    { type: 'heading', level: 2, text: '1. Who these terms are for' },
    words('A sample text. These terms are the agreement between your business and Mondapac.'),
    { type: 'heading', level: 2, text: '12. Changes to these terms' },
    words('We will give you at least 30 days notice of a change and ask you to accept it.'),
  ],
};
const router = { refresh: () => undefined } as never;

createRoot(document.getElementById('root')!).render(
  <AppRouterContext value={router}>
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <div className="flex flex-col gap-6 p-4">
        <h1 className="m-0 text-xl font-semibold text-fg">Dashboard</h1>
        <TermsNoticeBanner asked={asked} isOwner now={now} />
        <TermsNoticeBanner asked={{ ...asked, stops: false }} isOwner now={now} />
        <TermsNoticeBanner asked={{ ...asked, state: 'stopped' }} isOwner={false} now={now} />
        <TermsNoticeBanner asked={{ ...asked, state: 'stopped' }} isOwner now={now} />
        <SellerTermsPage terms={terms} asked={asked} now={now} csrfToken="" />
      </div>
    </NextIntlClientProvider>
  </AppRouterContext>,
);
