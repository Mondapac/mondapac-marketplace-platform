import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PriceListPage } from '../../src/assistant/price-list-page.tsx';

// The real price list page inside a stand-in page frame.
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
    <main className="mx-auto flex max-w-5xl flex-col gap-4 p-4 text-fg">
      <PriceListPage csrfToken="shots" />
    </main>
  </NextIntlClientProvider>,
);
