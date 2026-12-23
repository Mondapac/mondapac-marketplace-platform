import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ModuleForm } from '../../src/content/pages/module-form.tsx';
import { blankConfig } from '../../src/content/pages/module-schema.ts';

// `#<module>` a form with its permission to upload, `#<module>-fail` an upload the API refuses.
const view = window.location.hash.slice(1);
const mode = /-(ok|fail)$/.exec(view)?.[1];
const module = view.replace(/-(ok|fail)$/, '');
window.fetch = (() =>
  Promise.resolve(
    new Response(
      JSON.stringify(
        mode === 'fail'
          ? { code: 'file.too-small' }
          : { imageId: '01990000-0000-7000-8000-0000000000aa' },
      ),
      { status: mode === 'fail' ? 422 : 200, headers: { 'content-type': 'application/json' } },
    ),
  )) as typeof fetch;

function Shot() {
  const [draft, setDraft] = useState<Record<string, unknown>>(
    module === 'tiles'
      ? {
          view: 'row',
          items: [
            { title: 'Fresh fruit', href: '/offers', image: { ref: 'apple', alt: '' } },
            { title: 'Offers', href: '/offers', tone: 'brand' },
          ],
        }
      : blankConfig(module),
  );
  return (
    <main className="mx-auto max-w-2xl p-4">
      <ModuleForm
        module={module}
        draft={draft}
        errors={new Map()}
        upload={{ csrfToken: 'tok' }}
        onChange={setDraft}
      />
    </main>
  );
}
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <Shot />
  </NextIntlClientProvider>,
);
