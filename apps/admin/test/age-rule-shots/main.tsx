import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CategoryAgeRulesSection } from '../../src/categories/category-age-rules.tsx';

// A throwaway page: the Age restriction section with a mocked relay. `?v=` picks the case:
// edit (own and inherited rules), none, error. The read-only case is `?v=read`.
const variant = new URLSearchParams(location.search).get('v') ?? 'edit';
const CATEGORY = '0190a000-0000-7000-8000-000000000002';
const PARENT = '0190a000-0000-7000-8000-000000000001';
const body = {
  categoryId: CATEGORY,
  regions: ['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'],
  own: [{ regionCode: 'QLD', minimumAge: 18, categoryId: CATEGORY, inherited: false }],
  effective: [
    { regionCode: null, minimumAge: 16, categoryId: PARENT, inherited: true },
    { regionCode: 'QLD', minimumAge: 18, categoryId: CATEGORY, inherited: false },
  ],
};
window.fetch = ((_: string, init?: RequestInit) => {
  if (variant === 'error' && (init?.method ?? 'GET') === 'PUT') {
    return Promise.resolve(
      new Response(JSON.stringify({ code: 'age-rule.region-unknown' }), { status: 422 }),
    );
  }
  return Promise.resolve(
    new Response(JSON.stringify(variant === 'none' ? { ...body, own: [], effective: [] } : body), {
      status: 200,
    }),
  );
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages}>
    <div className="mx-auto max-w-3xl p-4">
      <CategoryAgeRulesSection
        category={{ id: CATEGORY, status: 'active' } as never}
        canEdit={variant !== 'read'}
        csrfToken="tok"
      />
    </div>
  </NextIntlClientProvider>,
);
