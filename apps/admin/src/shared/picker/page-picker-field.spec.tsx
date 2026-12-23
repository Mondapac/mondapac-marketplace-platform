// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PagePickerField, type LinkPage } from './page-picker-field.tsx';
import { SiteCategoryPickerField, useSiteCategories } from './site-category-picker-field.tsx';

const call = vi.mocked(callApi);
const LANDING = 'landing-page:0190a000-0000-7000-8000-000000000001';
const page = (ref: string, title: string, path: string, live = true): LinkPage => ({
  ref,
  kind: ref.split(':')[0] as LinkPage['kind'],
  key: ref.split(':')[1]!,
  title,
  path,
  live,
});
const PAGES = [
  page('site-page:offers', 'Offers', '/offers'),
  page('info-page:help', 'Help', '/help'),
  page(LANDING, 'Eid gifts', '/l/eid', false),
];
const category = (id: string, parentId: string | null, name: string, inMenu = true) => ({
  id,
  parentId,
  name,
  inMenu,
});
const TREE = [
  category('meat', null, 'Meat'),
  category('beef', 'meat', 'Beef'),
  category('steaks', 'beef', 'Steaks', false),
];
const paths = () => call.mock.calls.map(([, path]) => path);
const mount = (field: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {field}
    </NextIntlClientProvider>,
  );

function Pages({ start = [] }: { readonly start?: readonly string[] }) {
  const [ids, setIds] = useState(start);
  return (
    <PagePickerField label="Pages" ids={ids} max={5} ordered disabled={false} onChange={setIds} />
  );
}
function Categories() {
  const [ids, setIds] = useState<readonly string[]>(['gone']);
  const categories = useSiteCategories();
  return (
    <SiteCategoryPickerField
      label="Categories"
      categories={categories}
      ids={ids}
      max={5}
      ordered
      disabled={false}
      onChange={setIds}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  call.mockImplementation((_method, path) => {
    if (path === 'catalog/categories') {
      return Promise.resolve({ ok: true, status: 200, body: { categories: TREE } } as never);
    }
    const query = new URLSearchParams(path.split('?')[1]);
    const ids = query.get('ids')?.split(',');
    const text = (query.get('q') ?? '').toLowerCase();
    const items = PAGES.filter((row) =>
      ids === undefined ? row.title.toLowerCase().includes(text) : ids.includes(row.ref),
    );
    return Promise.resolve({
      ok: true,
      status: 200,
      body: { items, total: items.length },
    } as never);
  });
});
afterEach(cleanup);

describe('the page picker', () => {
  it('offers the pages of all kinds with kind and address, and marks one that is not live', async () => {
    mount(<Pages />);
    fireEvent.click(screen.getByRole('combobox', { name: 'Add to Pages' }));
    const landing = await screen.findByRole('option', { name: /Eid gifts/ });
    expect(landing.textContent).toContain('Landing page · /l/eid');
    expect(landing.textContent).toContain('Not live');
    fireEvent.click(screen.getByRole('option', { name: /Help/ }));
    expect(within(screen.getAllByRole('listitem')[0]!).getByText('Help')).toBeTruthy();
  });

  it('asks the API for a typed name', async () => {
    mount(<Pages />);
    fireEvent.click(screen.getByRole('combobox', { name: 'Add to Pages' }));
    await screen.findByRole('option', { name: /Offers/ });
    fireEvent.change(screen.getByRole('combobox', { name: 'Search pages by name' }), {
      target: { value: 'eid & co' },
    });
    await waitFor(() => expect(paths().at(-1)).toMatch(/&q=eid%20%26%20co$/));
  });

  it('names what is chosen by its refs, and keeps a page that is gone readable', async () => {
    mount(<Pages start={[LANDING, 'site-page:old']} />);
    await screen.findByText('Eid gifts');
    expect(paths()).toContain(`storefront/admin/link-pages?ids=${LANDING},site-page:old`);
    const [, gone] = screen.getAllByRole('listitem');
    expect(gone!.textContent).toContain('old');
    expect(gone!.textContent).toContain('Not live');
  });
});

describe('the site category picker', () => {
  it('reads the tree once and offers every level with the path above it', async () => {
    mount(<Categories />);
    await screen.findByText('Not shown');
    fireEvent.click(screen.getByRole('combobox', { name: 'Add to Categories' }));
    const steaks = await screen.findByRole('option', { name: /Steaks/ });
    expect(steaks.textContent).toContain('Meat › Beef');
    expect(steaks.textContent).toContain('Not shown');
    expect(paths()).toEqual(['catalog/categories']);
  });

  it('offers another try when the tree cannot be read', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 503, code: 'x', details: {} },
    } as never);
    mount(<Categories />);
    fireEvent.click(screen.getByRole('combobox', { name: 'Add to Categories' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Try again' }))[0]!);
    expect(await screen.findByRole('option', { name: /^Beef/ })).toBeTruthy();
  });
});
