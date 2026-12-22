import { PageHeader } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { AttributesView } from '../../src/attributes/attributes-view.tsx';
import { FeatureSetPage } from '../../src/attributes/feature-set-page.tsx';
import { FeatureSetsView } from '../../src/attributes/feature-sets-view.tsx';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const locales = { default: 'en-AU', supported: ['en-AU'] };
const set = (n: number, code: string, status = 'active') => ({
  id: id(n),
  code,
  names: { 'en-AU': code.replace('-', ' ').replace(/^./, (c) => c.toUpperCase()) },
  status,
  revisionNo: 1,
  groupCount: 2,
  attributeCount: 5,
  productCount: 12 * n,
});
const attr = (code: string, name: string, required: boolean, n: number) => ({
  code,
  required,
  isVariantOption: false,
  attributeId: id(100 + n),
  names: { 'en-AU': name },
  dataType: 'select',
  status: 'active',
  material: false,
});
const detail = {
  ...set(1, 'packaged-food'),
  version: 3,
  names: { 'en-AU': 'Packaged food' },
  createdAt: '2026-10-01T01:00:00.000Z',
  groups: [
    {
      groupCode: 'core',
      attributes: [
        attr('brand', 'Brand', true, 1),
        attr(
          'net-weight-per-unit-as-printed-on-label',
          'Net weight per unit as printed on the label of the packaged product',
          true,
          2,
        ),
      ],
    },
    {
      groupCode: 'taste',
      attributes: [
        attr('flavour', 'Flavour', false, 3),
        attr('ingredients', 'Ingredients list', true, 4),
        attr('storage', 'Storage instructions', false, 5),
      ],
    },
  ],
  locales,
};
window.fetch = ((input: string) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  let body: unknown = { code: 'not-found' };
  if (path === 'catalog/admin/feature-sets')
    body = {
      items: [
        set(1, 'packaged-food'),
        set(2, 'fresh-meat'),
        set(3, 'bakery'),
        set(4, 'retired-set', 'archived'),
      ],
      truncated: false,
      locales,
      review: { reviewed: true, risk: 'medium' },
    };
  else if (path.startsWith('catalog/admin/feature-sets/')) body = detail;
  else if (path === 'catalog/admin/attributes' && !input.includes('status=active'))
    body = { items: [], total: 0, page: 1, pageSize: 25, paging: 'pages', hasNext: false };
  if (path === 'catalog/admin/attributes' && input.includes('status=active'))
    body = {
      items: [
        {
          id: id(150),
          code: 'colour',
          names: { 'en-AU': 'Colour' },
          dataType: 'select',
          isVariantOption: false,
          material: false,
        },
        {
          id: id(151),
          code: 'brand',
          names: { 'en-AU': 'Brand' },
          dataType: 'select',
          isVariantOption: false,
          material: false,
        },
      ],
      locales,
    };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

const view = new URLSearchParams(location.search).get('view');
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {view === 'edit' ? <FeatureSetPage code="packaged-food" canEdit csrfToken="tok" /> : null}
      {view === 'edit' ? null : (
        <PageHeader
          title={
            view === 'attributes'
              ? messages.attributes.title
              : messages.attributes['feature-sets'].title
          }
        />
      )}
      {view === 'edit' ? null : view === 'attributes' ? (
        <AttributesView
          canEdit
          csrfToken="tok"
          canDecide={false}
          initialTab="attributes"
          paging="pages"
          accountId={id(99)}
          marketId="AU"
          zone="Australia/Brisbane"
        />
      ) : (
        <FeatureSetsView canEdit initialId={null} csrfToken="tok" />
      )}
    </main>
  </NextIntlClientProvider>,
);
