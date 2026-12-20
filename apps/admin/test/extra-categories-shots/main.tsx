import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ExtraCategoriesCard } from '../../src/sellers/extra-categories-card.tsx';
import { extraCategoryOptions } from '../../src/sellers/extra-categories-types.ts';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const view = new URLSearchParams(window.location.search).get('view') ?? 'list';
const options = extraCategoryOptions([
  { id: id(1), parentId: null, depth: 0, name: 'Bakery' },
  { id: id(2), parentId: id(1), depth: 1, name: 'Bread and rolls' },
  { id: id(3), parentId: id(1), depth: 1, name: 'Cakes and pastries' },
  { id: id(4), parentId: null, depth: 0, name: 'Seafood' },
  { id: id(5), parentId: id(4), depth: 1, name: 'Fresh fish' },
  { id: id(6), parentId: null, depth: 0, name: 'Pantry' },
  { id: id(7), parentId: id(6), depth: 1, name: 'Spices and seasonings' },
]);
const items =
  view === 'empty'
    ? []
    : [
        {
          id: id(11),
          categoryId: id(2),
          categoryName: 'Bread and rolls',
          parentName: 'Bakery',
          depth: 1,
          reason:
            'Sells flatbread baked daily by a partner bakery next door; checked the supply note.',
          endsAt: '2027-03-31T14:00:00.000Z',
          live: true,
          addedAt: '2026-12-19T01:20:00.000Z',
          addedBy: { kind: 'member' as const, displayName: 'Sara (Catalogue)' },
        },
        {
          id: id(12),
          categoryId: id(7),
          categoryName: 'Spices and seasonings',
          parentName: 'Pantry',
          depth: 1,
          reason: 'Ramadan trial of spice boxes.',
          endsAt: '2026-12-01T13:00:00.000Z',
          live: false,
          addedAt: '2026-11-02T03:00:00.000Z',
          addedBy: { kind: 'member' as const, displayName: 'Omar' },
        },
      ];
window.fetch = ((input: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  if (method === 'POST' && view === 'limit') {
    return Promise.resolve(
      new Response(JSON.stringify({ code: 'category-exception.limit', max: 20 }), { status: 409 }),
    );
  }
  return Promise.resolve(new Response(JSON.stringify({ items, max: 20 }), { status: 200 }));
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-4xl p-4 md:p-6">
      <PageHeader title="Al-Noor Halal Meats" className="mb-4" />
      <ExtraCategoriesCard
        sellerId={id(100)}
        initial={{ items, max: 20 }}
        options={options}
        canEdit
        csrfToken="tok"
      />
    </main>
  </NextIntlClientProvider>,
);
