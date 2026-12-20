import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { AttributesSection } from '../../src/catalog/attributes-section.tsx';
import type { AttributeInputs } from '../../src/catalog/draft-content.ts';
import type { FormField } from '../../src/catalog/types.ts';

// The seller Brand field (brands v2 phase 4) with a mocked picker route. Scenario `?s=`:
// linked (a brand of the list), alias (another spelling), unlinked (a text not in the list),
// empty (to open the list).
const BRANDS = [
  { name: 'Acme Tea', aliases: ['Akme'] },
  { name: 'Al Wadi Al Akhdar', aliases: [] },
  { name: 'Alyssa Farms', aliases: [] },
  { name: 'Baraka Foods', aliases: ['Barakah'] },
  { name: 'Golden Acre', aliases: [] },
];
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const PROPOSALS = {
  items: [
    {
      id: id(20),
      name: 'Old Mill',
      status: 'turned-down',
      reason: 'This is a shop name, not a brand on the pack.',
      proposedAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-02T00:00:00Z',
    },
    {
      id: id(21),
      name: 'Sunny Valley',
      status: 'approved',
      reason: null,
      proposedAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-03T00:00:00Z',
    },
  ],
  openCount: 0,
  maxOpen: 5,
  hasOwnBrandProduct: true,
};
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : input.toString(), 'http://x');
  if (url.pathname.endsWith('/own-brand')) {
    return Promise.resolve(new Response(JSON.stringify({ productId: id(1), ownBrand: true })));
  }
  if (url.pathname.endsWith('catalog/seller/brands') && init?.method !== 'POST') {
    return Promise.resolve(new Response(JSON.stringify(PROPOSALS)));
  }
  const search = (url.searchParams.get('search') ?? '').toLowerCase();
  const items = BRANDS.flatMap((brand, n) => {
    const inName = brand.name.toLowerCase().includes(search);
    const alias = brand.aliases.find((a) => a.toLowerCase().includes(search));
    if (!inName && alias === undefined) return [];
    return [
      {
        id: id(n),
        slug: brand.name.toLowerCase().replace(/ /g, '-'),
        name: brand.name,
        matchedAlias: inName ? null : (alias ?? null),
      },
    ];
  });
  const hit = BRANDS.findIndex(
    (brand) =>
      brand.name.toLowerCase() === search || brand.aliases.some((a) => a.toLowerCase() === search),
  );
  const body = {
    items,
    match: search === '' || hit < 0 ? null : { id: id(hit), name: BRANDS[hit]!.name },
  };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
};

const field = (code: string, name: string, required = false): FormField => ({
  code,
  dataType: 'text',
  localizable: false,
  required,
  isVariantOption: false,
  bounds: { maxLength: 80 },
  names: { 'en-AU': name },
  options: [],
});
const scenario = new URLSearchParams(location.search).get('s') ?? 'linked';
const START: Record<string, string> = {
  linked: 'Acme Tea',
  alias: 'Barakah',
  unlinked: "Grandma's Kitchen",
  empty: '',
  own: "Grandma's Kitchen",
  dialog: "Grandma's Kitchen",
};

function Page() {
  const [inputs, setInputs] = useState<AttributeInputs>({
    brand: START[scenario] ?? '',
    'pack-size': '500 g',
  });
  return (
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <main className="mx-auto max-w-3xl p-4">
        <AttributesSection
          fields={[field('brand', 'Brand', true), field('pack-size', 'Pack size')]}
          units={[]}
          inputs={inputs}
          locales={['en-AU']}
          defaultLocale="en-AU"
          refused={[]}
          onChange={(code, value) => setInputs({ ...inputs, [code]: value })}
          productId={id(1)}
          csrfToken="csrf"
          suggestions={[]}
          onSuggested={() => undefined}
          ownBrand={scenario === 'own' || scenario === 'dialog'}
        />
      </main>
    </NextIntlClientProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Page />);
