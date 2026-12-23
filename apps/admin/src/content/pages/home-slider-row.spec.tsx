// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { hasLiveBanner } from './home-slider-row.tsx';
import { PageContent } from './page-content.tsx';
import type { PageDetail } from './page-types.ts';
import { BANNER, SEC_HERO, layoutPage, page, placement } from './test-data.ts';

const call = vi.mocked(callApi);
const ORDER = 'storefront/admin/slides/order?position=home.hero';

const banner = placement({ id: BANNER, module: 'banner', config: { title: 'Fresh' } });
const published = (over: Partial<NonNullable<PageDetail['published']>> = {}) => ({
  versionNo: 2,
  placements: { top: [banner] },
  ...over,
});
const home = (over: Partial<PageDetail> = {}): PageDetail =>
  page({
    kind: 'system',
    systemKey: 'home',
    slug: null,
    path: '/',
    templateKey: 'system.home',
    slots: [{ key: 'top', kind: 'modules', modules: ['banner'], min: 0, max: 5, width: 'full' }],
    published: published(),
    ...over,
  });

const answer = (...statuses: ('live' | 'scheduled')[]) =>
  call.mockResolvedValue({
    ok: true,
    status: 200,
    body: {
      position: 'home.hero',
      scope: 'all',
      scopeId: null,
      maxActive: 8,
      slides: statuses.map((status, n) => ({ id: String(n), status })),
    },
  });

const mount = (detail: PageDetail, canReadSlides = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PageContent
        page={detail}
        canEdit
        canReadSlides={canReadSlides}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
const row = () => screen.getByRole('region', { name: 'Home slider' });

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('the Home slider row', () => {
  it('stands above Top, counts the live slides only and links to Slides', async () => {
    answer('live', 'live', 'scheduled');
    mount(home());
    expect(await within(row()).findByText('2 live slides')).toBeTruthy();
    expect(call.mock.calls).toEqual([['GET', ORDER]]);
    expect(within(row()).getByRole('link', { name: 'Open Slides' }).getAttribute('href')).toBe(
      '/content/slides',
    );
    const top = screen.getByRole('region', { name: 'Top' });
    expect(row().compareDocumentPosition(top)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('is there on a page with sections too', async () => {
    answer('live');
    const base = layoutPage();
    mount(home({ slots: base.slots, draft: base.draft, layoutRules: base.layoutRules! }));
    expect(await within(row()).findByText('1 live slide')).toBeTruthy();
    const hero = screen.getByRole('region', { name: 'Hero' });
    expect(row().compareDocumentPosition(hero)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('says what buyers see when nothing is live', async () => {
    answer('scheduled');
    mount(home());
    expect(
      await within(row()).findByText('No live slides. Buyers see the first banner.'),
    ).toBeTruthy();
    cleanup();
    mount(home({ published: published({ placements: { top: [] } }) }));
    expect(await within(row()).findByText('No live slides. Buyers see no slider.')).toBeTruthy();
  });

  it('says when more slides are live than buyers see', async () => {
    answer(...Array.from({ length: 9 }, () => 'live' as const));
    mount(home());
    expect(await within(row()).findByText('9 live slides. Buyers see the first 8.')).toBeTruthy();
  });

  it('keeps the link when the count cannot be read', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'network' } });
    mount(home());
    expect(
      await within(row()).findByText('The number of live slides is unavailable right now.'),
    ).toBeTruthy();
    expect(within(row()).getByRole('link', { name: 'Open Slides' })).toBeTruthy();
  });

  it('asks for nothing and links nowhere without the slide read key', () => {
    mount(home(), false);
    expect(row().textContent).toContain('Shown at the top of the home page');
    expect(within(row()).queryByRole('link')).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it('is not on any other page', () => {
    mount(page());
    expect(screen.queryByRole('region', { name: 'Home slider' })).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });
});

describe('hasLiveBanner', () => {
  it('counts a shown banner of the published version, not of the draft', () => {
    expect(hasLiveBanner(home())).toBe(true);
    expect(hasLiveBanner(home({ published: null }))).toBe(false);
  });

  it('leaves out a hidden banner and one in a hidden section', () => {
    const off = published({ placements: { top: [{ ...banner, enabled: false }] } });
    expect(hasLiveBanner(home({ published: off }))).toBe(false);
    const section = layoutPage().draft.layout!.hero![0]!;
    expect(section.id).toBe(SEC_HERO);
    const layout = (shown: boolean) => published({ layout: { top: [{ ...section, shown }] } });
    expect(hasLiveBanner(home({ published: layout(false) }))).toBe(false);
    expect(hasLiveBanner(home({ published: layout(true) }))).toBe(true);
  });
});
