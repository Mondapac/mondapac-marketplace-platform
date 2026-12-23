import { Toaster } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { TaxonomyView } from '../../src/blog/taxonomy/taxonomy-view.tsx';

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <div className="sticky top-0 z-30 flex h-(--mp-size-topbar-phone) items-center border-b border-line bg-surface px-4 font-semibold md:h-(--mp-size-topbar)">
      Admin
    </div>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <h1 className="mb-4 text-2xl font-semibold">Blog categories and tags</h1>
      <TaxonomyView
        canEdit
        canUpload
        csrfToken="csrf-1"
        tab="tags"
        tagsList={{
          paging: 'pages',
          accountId: 'acc-1',
          marketId: 'AU',
          zone: 'Australia/Brisbane',
        }}
      />
    </main>
    <Toaster labels={{ region: 'Action notifications', close: 'Close notification' }} />
  </NextIntlClientProvider>,
);
