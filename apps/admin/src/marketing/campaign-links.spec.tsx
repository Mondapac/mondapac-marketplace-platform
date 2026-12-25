// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import '../../test/confirm-question.ts';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { CampaignLinksSection } from './campaign-links.tsx';
import {
  pageOf,
  problemOfLink,
  type CampaignLink,
  type CampaignLinks,
  type CampaignPartner,
} from './link-types.ts';
import type { CampaignReport } from './report-types.ts';
import { REPORT, RESULTS, withoutFigures } from './report.fixture.ts';
import type { CampaignDetail } from './types.ts';

const call = vi.mocked(callApi);
const SITE = 'https://shop.example.test';
const id = (n: string) => `0190a000-0000-7000-8000-0000000000${n}`;
const LINKS = `marketing/admin/campaigns/${id('a1')}/links`;
const PARTNERS = `marketing/admin/campaigns/${id('a1')}/partners`;
const bio: CampaignLink = {
  id: id('c1'),
  slug: 'eid-bread',
  label: 'Instagram bio',
  path: '/offers',
  active: true,
  version: 2,
  createdAt: '2026-12-24T00:00:00Z',
  opens: 1204,
};
const cook: CampaignPartner = {
  id: id('d1'),
  promotionId: id('b1'),
  name: 'Bakery page',
  version: 1,
  createdAt: '2026-12-24T00:00:00Z',
  inCampaign: true,
  code: 'BREAD10',
  promotionName: 'Bread 10% off',
  promotionStatus: 'ACTIVE',
};
const code = (promotion: string, name: string, text: string | null) => ({
  promotionId: id(promotion),
  countedMinor: '0',
  issues: [],
  offer: {
    name,
    type: text === null ? ('CART_DISCOUNT' as const) : ('CART_CODE' as const),
    code: text,
    funding: 'PLATFORM' as const,
    status: 'ACTIVE' as const,
    startsAt: '2027-02-07T14:00:00Z',
    endsAt: null,
    testMode: false,
    joinedSellers: 0,
  },
});
const campaign: Pick<CampaignDetail, 'id' | 'name' | 'state' | 'offers'> = {
  id: id('a1'),
  name: 'Eid',
  state: 'RUNNING',
  offers: {
    state: 'read',
    count: 3,
    notReady: 0,
    items: [
      code('b1', 'Bread 10% off', 'BREAD10'),
      code('b2', 'Sweets 5% off', 'SWEET5'),
      code('b3', 'Big basket', null),
    ],
  },
};
const read = (patch: Partial<CampaignLinks> = {}): CampaignLinks => ({
  counting: true,
  links: [bio],
  offersState: 'read',
  partners: [cook],
  ...patch,
});
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const no = (status: number, failure: string, fields?: readonly object[]) => ({
  ok: false as const,
  failure: { status, code: failure, ...(fields === undefined ? {} : { details: { fields } }) },
});
type Answer = ReturnType<typeof ok> | ReturnType<typeof no>;
/** The readings in turn (the last one repeats) and the answer of every command. */
function answers(readings: readonly Answer[], command: Answer = ok({ id: id('c1') })) {
  let turn = 0;
  call.mockImplementation((method) =>
    Promise.resolve(
      (method === 'GET' ? readings[Math.min(turn++, readings.length - 1)]! : command) as Awaited<
        ReturnType<typeof callApi>
      >,
    ),
  );
}
const commands = () =>
  call.mock.calls
    .filter(([method]) => method !== 'GET')
    .map(([method, target, body]) =>
      body === undefined ? [method, target] : [method, target, body],
    );
const show = async (
  patch: {
    manage?: boolean;
    state?: CampaignDetail['state'];
    siteOrigin?: string | null;
    offers?: CampaignDetail['offers'];
    report?: CampaignReport | null;
  } = {},
) => {
  const { manage = true, state = 'RUNNING', siteOrigin = SITE, offers = campaign.offers } = patch;
  const { report = null } = patch;
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <CampaignLinksSection
        campaign={{ ...campaign, state, offers }}
        manage={manage}
        csrfToken="csrf-1"
        siteOrigin={siteOrigin}
        report={report}
      />
    </NextIntlClientProvider>,
  );
  await waitFor(() => expect(screen.queryByText('Loading links and partner codes')).toBeNull());
};
const dialog = () => within(screen.getByRole('dialog'));
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(dialog().getByLabelText(label), { target: { value } });
const menu = async (row: string, item: string) => {
  press(`Actions for ${row}`);
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
};

const writeText = vi.fn<(text: string) => Promise<void>>();
beforeEach(() => {
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the links of a campaign', () => {
  it('shows each link with its whole address, page and openings, and copies it', async () => {
    answers([ok(read())]);
    await show();
    const row = screen.getByText('Instagram bio').closest('tr')!;
    expect(row.textContent).toContain(`${SITE}/go/eid-bread`);
    expect(row.textContent).toContain('/offers');
    expect(row.textContent).toContain('1,204');
    expect(screen.queryByText(/Counting links is switched off/)).toBeNull();
    await menu('Instagram bio', 'Copy link');
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${SITE}/go/eid-bread`));
  });

  it('says that the Market counts no links', async () => {
    answers([ok(read({ counting: false }))]);
    await show();
    expect(screen.getByText(/Counting links is switched off in this market/)).toBeTruthy();
  });

  it('shows what each link and partner code brought once the results are read', async () => {
    answers([ok(read({ links: [bio, { ...bio, id: id('c2'), label: 'Flyer' }] }))]);
    const cells = (name: string) =>
      [...screen.getByText(name).closest('tr')!.querySelectorAll('td, th')].map(
        (cell) => cell.textContent,
      );
    const sources = [
      { kind: 'link' as const, id: bio.id, orders: 41, sales: '328000' },
      { kind: 'partner' as const, id: cook.id, orders: null, sales: null },
    ];
    const report = { ...REPORT, results: { ...RESULTS, sources } };
    await show({ report });
    expect(cells('Instagram bio')).toEqual(expect.arrayContaining(['41', '$3,280.00']));
    expect(cells('Flyer')).toEqual(expect.arrayContaining(['0', '$0.00']));
    expect(cells('Bakery page')).toEqual(expect.arrayContaining(['Held back', 'Held back']));
    cleanup();
    // Beside a link that is held back, one without orders is too.
    const held = { ...sources[0]!, orders: null, sales: null };
    await show({ report: { ...report, results: { ...RESULTS, sources: [held] } } });
    expect(cells('Flyer')).toEqual(expect.arrayContaining(['Held back']));
    cleanup();
    // Off for the Market, the links have no such columns; a code works without counting.
    await show({ report: { ...report, countsLinks: false } });
    expect(screen.getAllByRole('columnheader', { name: 'Orders' })).toHaveLength(1);
    for (const none of [null, withoutFigures('preparing')]) {
      cleanup();
      await show({ report: none });
      expect(screen.queryByRole('columnheader', { name: 'Orders' })).toBeNull();
    }
  });

  it('adds a link; a pasted address of our site becomes a page', async () => {
    answers([ok(read({ links: [] })), ok(read())]);
    await show();
    press('Add link…');
    type('Name', 'Instagram bio');
    type('Address', 'Eid Bread');
    type('Page to open', `${SITE}/offers`);
    fireEvent.click(dialog().getByRole('button', { name: 'Create link' }));
    expect(await screen.findByText(`${SITE}/go/eid-bread`)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(commands()).toEqual([
      ['POST', LINKS, { slug: 'eid-bread', label: 'Instagram bio', path: '/offers' }],
    ]);
  });

  it.each([
    [no(400, 'validation.failed', [{ path: 'path', code: 'value' }]), /Choose a page of our own/],
    [no(409, 'marketing.link-taken'), /This address is already used/],
    [no(400, 'validation.failed', [{ path: 'slug', code: 'too-many' }]), /at most 50 links/],
  ])('keeps the dialog open on a refusal', async (refusal, text) => {
    answers([ok(read())], refusal);
    await show();
    press('Add link…');
    fireEvent.click(dialog().getByRole('button', { name: 'Create link' }));
    expect(await dialog().findByText(text)).toBeTruthy();
  });

  it('edits the name and page of a link, never its address', async () => {
    answers([ok(read())]);
    await show();
    await menu('Instagram bio', 'Edit…');
    expect(dialog().getByLabelText<HTMLInputElement>('Address').disabled).toBe(true);
    type('Name', 'Profile');
    fireEvent.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(commands()).toEqual([
      [
        'PATCH',
        `marketing/admin/campaign-links/${bio.id}`,
        { expectedVersion: 2, label: 'Profile', path: '/offers', active: true },
      ],
    ]);
  });

  it('switches the counting of a link off at once and shows what is stored', async () => {
    answers([ok(read()), ok(read({ links: [{ ...bio, active: false, version: 3 }] }))]);
    await show();
    const toggle = () => screen.getByRole('switch', { name: 'Count Instagram bio' });
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    fireEvent.click(toggle());
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('false'));
    expect(commands()).toEqual([
      [
        'PATCH',
        `marketing/admin/campaign-links/${bio.id}`,
        { expectedVersion: 2, label: 'Instagram bio', path: '/offers', active: false },
      ],
    ]);
  });

  it('asks before a link is removed, and says why a used one stays', async () => {
    answers([ok(read())], no(409, 'marketing.in-use'));
    await show();
    await menu('Instagram bio', 'Remove…');
    expect(screen.getByText('Remove “Instagram bio”?')).toBeTruthy();
    expect(commands()).toEqual([]);
    press('Remove');
    expect(await screen.findByText(/Switch its counting off instead/)).toBeTruthy();
    expect(commands()).toEqual([
      ['DELETE', `marketing/admin/campaign-links/${bio.id}?expectedVersion=2`],
    ]);
  });

  it('gives a viewer the links with no command but Copy link', async () => {
    answers([ok(read())]);
    await show({ manage: false });
    expect(screen.queryByRole('button', { name: /Add/ })).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('switch').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Actions for Bakery page' })).toBeNull();
    press('Actions for Instagram bio');
    expect(await screen.findAllByRole('menuitem')).toHaveLength(1);
  });

  it('says why no more links can be added', async () => {
    const links = Array.from({ length: 50 }, (_, n) => ({ ...bio, id: id(String(10 + n)) }));
    answers([ok(read({ links }))]);
    await show();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add link…' }).disabled).toBe(
      true,
    );
    expect(screen.getByText('A campaign can have at most 50 links.')).toBeTruthy();
  });

  it('adds nothing to an ended campaign', async () => {
    answers([ok(read())]);
    await show({ state: 'ENDED' });
    expect(screen.queryByRole('button', { name: /Add/ })).toBeNull();
  });

  it('reads again after a failure', async () => {
    answers([no(503, 'unavailable'), ok(read())]);
    await show();
    press('Try again');
    expect(await screen.findByText('Instagram bio')).toBeTruthy();
  });
});

describe('the partner codes of a campaign', () => {
  it('shows whose code it is and which left the campaign', async () => {
    const gone = { ...cook, id: id('d2'), name: 'Aunt Mary', inCampaign: false };
    answers([
      ok(
        read({
          partners: [cook, { ...gone, code: null, promotionName: null, promotionStatus: null }],
        }),
      ),
    ]);
    await show();
    const row = screen.getByText('Bakery page').closest('tr')!;
    expect(row.textContent).toContain('BREAD10');
    expect(within(row).getByRole('link').getAttribute('href')).toBe(
      `/promotions/${cook.promotionId}`,
    );
    const other = screen.getByText('Aunt Mary').closest('tr')!;
    expect(other.textContent).toContain('Left the campaign');
    expect(other.textContent).toContain('Promotion not found');
  });

  it('offers only the codes of the campaign without a partner', async () => {
    answers([ok(read())]);
    await show();
    press('Add partner…');
    const choices = within(dialog().getByLabelText('Discount code')).getAllByRole('option');
    expect(choices.map((one) => one.textContent)).toEqual(['SWEET5 · Sweets 5% off']);
    type('Partner', 'Sweet cook');
    fireEvent.click(dialog().getByRole('button', { name: 'Add partner' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(commands()).toEqual([['POST', PARTNERS, { promotionId: id('b2'), name: 'Sweet cook' }]]);
  });

  it('renames a partner and removes one after asking', async () => {
    answers([ok(read())]);
    await show();
    await menu('Bakery page', 'Rename…');
    type('Partner', 'Bread page');
    fireEvent.click(dialog().getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await menu('Bakery page', 'Remove…');
    press('Remove');
    const target = `marketing/admin/campaign-partners/${cook.id}`;
    await waitFor(() =>
      expect(commands()).toEqual([
        ['PATCH', target, { expectedVersion: 1, name: 'Bread page' }],
        ['DELETE', `${target}?expectedVersion=1`],
      ]),
    );
  });

  it('reads again when the code got a partner meanwhile', async () => {
    answers([ok(read())], no(409, 'marketing.partner-taken'));
    await show();
    press('Add partner…');
    fireEvent.click(dialog().getByRole('button', { name: 'Add partner' }));
    fireEvent.click(await dialog().findByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(call.mock.calls.filter(([m]) => m === 'GET')).toHaveLength(2));
  });

  it('says why no code is shown', async () => {
    answers([ok(read({ offersState: 'off' }))]);
    await show();
    expect(screen.getByText(/Promotions are switched off in this market/)).toBeTruthy();
  });

  it.each([
    ['denied', /You need permission to manage promotions/],
    ['off', /Promotions are switched off/],
    ['unavailable', /The codes can’t be read right now/],
  ] as const)('with no partner yet, tells from the page that codes are %s', async (state, text) => {
    // With no partner the API looks nothing up and answers `read`.
    answers([ok(read({ partners: [] }))]);
    await show({ offers: { state, count: 2, notReady: 0, items: [] } });
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByText('No partner codes yet')).toBeTruthy();
    expect(screen.queryByText(/First create a promotion/)).toBeNull();
  });

  it('asks for no code in a campaign that has ended', async () => {
    answers([ok(read({ partners: [] }))]);
    await show({ state: 'ENDED' });
    expect(screen.getByText('This campaign has ended.')).toBeTruthy();
    expect(screen.queryByText(/First create a promotion|Choose one of/)).toBeNull();
  });

  it('says under the list that a code cannot be used, and that a used partner stays', async () => {
    answers([ok(read())], no(400, 'validation.failed', [{ path: 'promotionId', code: 'value' }]));
    await show();
    press('Add partner…');
    fireEvent.click(dialog().getByRole('button', { name: 'Add partner' }));
    expect(await dialog().findByText(/This code can’t be used/)).toBeTruthy();
    expect(dialog().getByLabelText('Discount code').getAttribute('aria-invalid')).toBe('true');
    cleanup();
    answers([ok(read())], no(409, 'marketing.in-use'));
    await show();
    await menu('Bakery page', 'Remove…');
    press('Remove');
    expect(await screen.findByText(/You can rename it/)).toBeTruthy();
  });
});

describe('what the panel sends and says', () => {
  it('takes only our own origin off a page', () => {
    expect(pageOf(` ${SITE}/offers?x=1 `, SITE)).toBe('/offers?x=1');
    expect(pageOf(SITE, SITE)).toBe('/');
    expect(pageOf(`${SITE}.evil.example/a`, SITE)).toBe(`${SITE}.evil.example/a`);
    expect(pageOf('https://other.example/a', SITE)).toBe('https://other.example/a');
    expect(pageOf('/offers', null)).toBe('/offers');
  });

  it('words an answer it does not know as a plain failure', () => {
    expect(problemOfLink({ status: 500, code: 'internal' })).toBe('generic');
    expect(problemOfLink({ status: 403, code: 'access.denied' })).toBe('denied');
  });
});
