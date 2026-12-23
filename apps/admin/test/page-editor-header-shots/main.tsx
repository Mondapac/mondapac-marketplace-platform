import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { PageContent } from '../../src/content/pages/page-content.tsx';
import type { PageDetail, Placement } from '../../src/content/pages/page-types.ts';
import { SHELF_A, SHELF_B, layoutPage, placement } from '../../src/content/pages/test-data.ts';

window.fetch = () => Promise.resolve(new Response('{}', { status: 404 }));

const view = window.location.hash.slice(1);
const id = (n: number) => `0190a000-0000-7000-8000-0000000002${String(n).padStart(2, '0')}`;
const at = (
  key: string,
  module: string,
  config: Record<string, unknown> = {},
  enabled = true,
): Placement => ({ ...placement({ id: key, module, config, enabled }), revision: 1 });

const base = layoutPage();
const main: Placement[] = [
  at(SHELF_A, 'product-shelf', { title: 'Dates', source: { kind: 'specials' }, limit: 12 }),
  at(SHELF_B, 'product-shelf', { source: { kind: 'bestsellers' }, limit: 8 }, false),
  at(id(1), 'tiles', { items: [{ title: 'Meat' }, { title: 'Bakery' }, { title: 'Dairy' }] }),
  at(id(2), 'sellers-near-you', { limit: 8 }),
  at(id(3), 'text-block', { blocks: [{ type: 'heading', level: 2, text: 'Opening hours' }] }),
  at(id(4), 'category-circles'),
  at(id(5), 'faq', { title: 'FAQ', items: [{}, {}] }),
  at(id(6), 'image-text', { heading: 'Our story' }),
  at(id(7), 'info-strip', { items: [{ icon: 'tax' }, { icon: 'local' }] }),
  at(id(8), 'brand-header', { name: 'Fresh Co' }),
  at(id(9), 'product-spotlight'),
];
const slot = base.slots.find((s) => s.key === 'main')!;
const sample = base.draft.layout!.main![0]!;
const detail: PageDetail = {
  ...base,
  ...(view === 'home'
    ? {
        kind: 'system' as const,
        id: null,
        systemKey: 'home',
        templateKey: 'system.home',
        path: '/',
        title: 'Home',
        hasDraft: false,
      }
    : view === 'legal'
      ? {
          kind: 'system' as const,
          id: null,
          systemKey: 'terms',
          templateKey: 'system.terms',
          path: '/terms',
          legal: true,
          title: 'Terms of use and conditions of sale for buyers',
        }
      : {}),
  slots: base.slots.map((s) => (s === slot ? { ...s, max: 20 } : s)),
  draft: {
    ...base.draft,
    ...(view === 'legal' ? { editedByYou: true } : {}),
    placements: { ...base.draft.placements, main },
    layout: {
      ...base.draft.layout!,
      main: [
        { ...sample, columns: [{ modules: [SHELF_A, SHELF_B] }, { modules: [id(1)] }] },
        {
          ...sample,
          id: id(50),
          preset: 'one',
          columns: [{ modules: main.slice(3).map((p) => p.id) }],
        },
      ],
    },
  },
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <PageContent
        page={detail}
        canEdit
        canPublish
        canArchive
        starts={{ copy: true, saveLayout: true }}
        csrfToken="tok"
        zone="Australia/Brisbane"
      />
    </main>
  </NextIntlClientProvider>,
);
