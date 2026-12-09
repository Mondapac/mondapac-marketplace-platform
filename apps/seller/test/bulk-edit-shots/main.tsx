import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BulkEditPage } from '../../src/assistant/bulk-edit-page.tsx';

// The real bulk edit review page inside a stand-in page frame.
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
    <main className="mx-auto flex max-w-5xl flex-col gap-4 p-4 text-fg">
      <BulkEditPage changeSetId="0190a000-0000-7000-8000-00000000d001" csrfToken="shots" />
    </main>
  </NextIntlClientProvider>,
);
