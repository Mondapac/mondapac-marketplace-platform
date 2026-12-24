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
const GOLD = 'gold';
const PROGRAMS = [
  {
    id: 'club',
    name: 'Mondapac Club',
    audience: 'buyer',
    status: 'off',
    plans: [
      { id: 'bronze', name: 'Bronze', published: true },
      { id: 'silver', name: 'Silver', published: true },
      { id: GOLD, name: 'Gold', published: false },
    ],
    benefits: ['assistant.seller', 'catalog.photo-studio'],
  },
];
/** The plan modules with a program chosen. */
const PLANS: Record<string, Record<string, unknown>> = {
  'plan-cards': {
    title: 'Choose your level',
    programId: 'club',
    planIds: ['silver', GOLD],
    featuredPlanId: GOLD,
    benefitCount: 4,
  },
  'plan-comparison': {
    title: 'Compare all benefits',
    programId: 'club',
    rows: ['assistant.seller'],
  },
  'my-membership': { programId: 'club', signedOutText: 'Sign in to see your level.' },
  'plan-calculator': { title: 'Is Gold Pass worth it?', programId: 'club', start: 4, max: 30 },
};
window.fetch = (input) =>
  Promise.resolve(
    new Response(
      String(input instanceof Request ? input.url : input).includes('plan-programs')
        ? JSON.stringify({ programs: PROGRAMS })
        : JSON.stringify(
            mode === 'fail'
              ? { code: 'file.too-small' }
              : { imageId: '01990000-0000-7000-8000-0000000000aa' },
          ),
      { status: mode === 'fail' ? 422 : 200, headers: { 'content-type': 'application/json' } },
    ),
  );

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
      : (PLANS[module] ?? blankConfig(module)),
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
