import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CategoryAllergenPresetSection } from '../../src/categories/category-allergen-preset.tsx';

// A throwaway page: the Allergen starting point section with a mocked relay. `?v=` picks the
// case: edit (own preset), inherited, none, error (a refused save), read.
const variant = new URLSearchParams(location.search).get('v') ?? 'edit';
const CATEGORY = '0190a000-0000-7000-8000-000000000002';
const PARENT = '0190a000-0000-7000-8000-000000000001';
const offered = [
  'milk',
  'egg',
  'peanut',
  'tree-nuts',
  'soy',
  'wheat',
  'fish',
  'shellfish',
  'sesame',
];
const own = { contains: ['milk'], mayContain: ['tree-nuts', 'soy'] };
const bodies: Record<string, unknown> = {
  edit: {
    categoryId: CATEGORY,
    offered,
    own,
    effective: { ...own, categoryId: CATEGORY, inherited: false },
  },
  read: {
    categoryId: CATEGORY,
    offered,
    own,
    effective: { ...own, categoryId: CATEGORY, inherited: false },
  },
  error: {
    categoryId: CATEGORY,
    offered,
    own,
    effective: { ...own, categoryId: CATEGORY, inherited: false },
  },
  inherited: {
    categoryId: CATEGORY,
    offered,
    own: { contains: [], mayContain: [] },
    effective: { contains: ['milk'], mayContain: ['soy'], categoryId: PARENT, inherited: true },
  },
  none: { categoryId: CATEGORY, offered, own: { contains: [], mayContain: [] }, effective: null },
};
window.fetch = ((_: string, init?: RequestInit) => {
  if (variant === 'error' && (init?.method ?? 'GET') === 'PUT') {
    return Promise.resolve(
      new Response(JSON.stringify({ code: 'category.not-editable' }), { status: 409 }),
    );
  }
  return Promise.resolve(new Response(JSON.stringify(bodies[variant]), { status: 200 }));
}) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en" messages={messages}>
    <div className="mx-auto max-w-3xl p-4">
      <CategoryAllergenPresetSection
        category={{ id: CATEGORY, status: 'active' } as never}
        canEdit={variant !== 'read'}
        csrfToken="tok"
      />
    </div>
  </NextIntlClientProvider>,
);
