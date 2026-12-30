import { Toaster } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import '../../app/globals.css';
import messages from '../../messages/en.json';
import { MonthEndDetailView } from '../../src/month-end/month-end-detail.tsx';
import { MonthEndListView } from '../../src/month-end/month-end-list.tsx';
import { DETAIL, LIST } from './fixtures.ts';

const props = {
  zone: 'Australia/Brisbane',
  csrfToken: 'x',
  keys: { create: true, download: true },
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="bg-canvas p-4 md:p-6">
      {window.location.hash === '#detail' ? (
        <MonthEndDetailView detail={DETAIL} {...props} />
      ) : (
        <MonthEndListView list={LIST} {...props} />
      )}
    </main>
    <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
  </NextIntlClientProvider>,
);
