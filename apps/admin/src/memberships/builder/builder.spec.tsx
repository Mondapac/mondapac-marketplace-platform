// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast, Toaster } from '@mondapac/ui';
import messages from '../../../messages/en.json';
import {
  aud,
  BUYER_CLUB,
  content,
  LANGUAGES,
  LIBRARY,
  plan,
  PROGRAMS,
  REFS,
  SELLER_PLANS,
  uuid,
} from '../../../test/membership-builder-data.ts';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

import { callApi } from '../../api/client.ts';
import { keyOf } from './create-dialogs.tsx';
import { contentOf, formOf, reminderDaysOf, unitsOf } from './draft-form.ts';
import { LibraryPage } from './library-page.tsx';
import { PlanEditor } from './plan-editor.tsx';
import { ProgramPage } from './program-page.tsx';
import { PlansList, ProgramsList } from './programs-list.tsx';
import type { BuilderPlan, Library, PlanContent, Program } from './types.ts';

const call = vi.mocked(callApi);
const GOLD = BUYER_CLUB.plans.find((each) => each.name === 'Gold')!;
const refuse = (status: number, code: string, details?: object) =>
  Promise.resolve({ ok: false, failure: { status, code, message: '', details } } as never);

const show = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      {node}
      <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
    </NextIntlClientProvider>,
  );
const editor = (
  over: {
    readonly plan?: BuilderPlan;
    readonly program?: Program;
    readonly library?: Library;
    readonly canEdit?: boolean;
    readonly tab?: string;
  } = {},
) =>
  show(
    <PlanEditor
      program={over.program ?? BUYER_CLUB}
      plan={over.plan ?? GOLD}
      library={over.library ?? LIBRARY}
      refs={REFS}
      languages={LANGUAGES}
      canEdit={over.canEdit ?? true}
      csrfToken="tok"
      zone="Australia/Brisbane"
      initialTab={over.tab ?? null}
    />,
  );
const programPage = (program: Program, canEdit = true, tab: string | null = null) =>
  show(
    <ProgramPage
      program={program}
      library={LIBRARY}
      refs={REFS}
      canEdit={canEdit}
      csrfToken="tok"
      initialTab={tab}
    />,
  );
const type = (
  label: string | RegExp,
  value: string,
  scope = screen as Pick<typeof screen, 'getByLabelText'>,
) => fireEvent.change(scope.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const sentContent = () => (call.mock.calls.at(-1)?.[2] as { content: PlanContent }).content;
/** The server's answer to a save: the content sent, one version on. */
const saves = () =>
  call.mockImplementation((_method, _path, body) => {
    const sent = body as { version: number; content: PlanContent };
    return Promise.resolve({
      ok: true,
      body: {
        ...GOLD,
        draft: { ...GOLD.draft!, version: sent.version + 1, content: sent.content },
      },
    } as never);
  });

beforeEach(() => {
  call.mockReset();
  push.mockReset();
  window.history.replaceState(null, '', '/memberships/programs/x/plans/y');
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  toast.dismiss?.();
});

describe('the draft form', () => {
  it('sends back exactly what it read, for every sample plan', () => {
    for (const program of [BUYER_CLUB, SELLER_PLANS]) {
      for (const each of program.plans) {
        const read = (each.draft ?? each.live)!.content;
        const { content: sent, issues } = contentOf(formOf(read, LIBRARY), LIBRARY);
        expect([...issues]).toEqual([]);
        expect(sent).toEqual(read);
      }
    }
  });

  it('keeps a piece the library no longer has, untouched', () => {
    const odd = { key: 'moon.phase', value: { deep: [1, { two: 'x' }] } };
    const { content: sent } = contentOf(
      formOf(content('Odd', { benefits: [odd] }), LIBRARY),
      LIBRARY,
    );
    expect(sent.benefits).toEqual([odd]);
  });

  it('reads numbers exactly', () => {
    expect(unitsOf('16.5', 2)).toBe(1650);
    expect(unitsOf('0.29', 2)).toBe(29);
    expect(unitsOf('1.005', 2)).toBeNull();
    expect(unitsOf('-1', 0)).toBeNull();
    expect(unitsOf('1e3', 0)).toBeNull();
    expect(reminderDaysOf('7, 30')).toEqual([30, 7]);
    expect(reminderDaysOf('7, 7')).toBeNull();
    expect(reminderDaysOf('91')).toBeNull();
  });

  it('uses the currency of the library, not a fixed one', () => {
    const yen = { ...LIBRARY, currency: 'JPY' };
    const form = formOf(content('X'), yen);
    const { content: sent } = contentOf(
      {
        ...form,
        offersOn: ['pass'],
        offers: [{ uid: 1, kind: 'pass', price: '900', months: '1', trialDays: '0', capacity: '' }],
      },
      yen,
    );
    expect(sent.offers[0]!.price).toEqual({ amountMinor: 900, currency: 'JPY' });
  });

  it('makes a key from a name', () => {
    expect(keyOf('Gold Pass 2027')).toBe('gold-pass-2027');
    expect(keyOf('1st Café')).toBe('st-cafe');
    expect(keyOf('باشگاه')).toBe('');
  });
});

describe('the plan page', () => {
  it('saves the whole draft at the version seen and has no publish button', async () => {
    saves();
    editor({ tab: 'benefits' });
    expect(screen.getByText('Draft saved. Live version: 3, since 1 Dec 2026.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /publish/i })).toBeNull();
    type('From each seller over', '69.50');
    press('Save draft');
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]!.slice(0, 2)).toEqual([
      'PUT',
      `memberships/admin/plans/${GOLD.id}/draft`,
    ]);
    expect(call.mock.calls[0]![2]).toMatchObject({ version: 4 });
    expect(sentContent()).toEqual({
      ...GOLD.draft!.content,
      benefits: GOLD.draft!.content.benefits.map((use) =>
        use.key === 'delivery.free'
          ? { key: use.key, value: { minimum: aud(6_950), perMonth: 8 } }
          : use,
      ),
    });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull());
    // The next save goes out at the version the first one answered.
    type('From each seller over', '70');
    press('Save draft');
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call.mock.calls[1]![2]).toMatchObject({ version: 5 });
  });

  it('refuses a stale save, keeps what was typed, and loads the latest on request', async () => {
    call.mockImplementationOnce(() => refuse(409, 'memberships.conflict'));
    editor({ tab: 'benefits' });
    type('From each seller over', '70');
    press('Save draft');
    expect(await screen.findByText(/Someone else saved this draft/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('From each seller over').value).toBe('70');
    const theirs = {
      ...GOLD,
      draft: {
        ...GOLD.draft!,
        version: 9,
        content: content('Gold', {
          benefits: [{ key: 'delivery.free', value: { minimum: aud(6_000), perMonth: null } }],
        }),
      },
    };
    call.mockResolvedValueOnce({ ok: true, body: { ...BUYER_CLUB, plans: [theirs] } } as never);
    press('Load the latest');
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLInputElement>('From each seller over').value).toBe('60'),
    );
    expect(call.mock.calls[1]!.slice(0, 2)).toEqual([
      'GET',
      `memberships/admin/programs/${BUYER_CLUB.id}`,
    ]);
    expect(screen.queryByText(/Someone else saved/)).toBeNull();
    saves();
    type('From each seller over', '61');
    press('Save draft');
    await waitFor(() => expect(call).toHaveBeenCalledTimes(3));
    expect(call.mock.calls[2]![2]).toMatchObject({ version: 9 });
  });

  it('is read-only without the draft key, and for a retired plan', () => {
    for (const over of [
      { canEdit: false },
      { plan: { ...GOLD, retiredAt: '2026-12-24T00:00:00.000Z' } },
      { program: { ...BUYER_CLUB, status: 'retired' as const } },
    ]) {
      for (const tab of ['details', 'audience', 'ways-in', 'benefits', 'life-cycle']) {
        const { container, unmount } = editor({ ...over, tab });
        const panel = within(container).getByRole('tabpanel');
        for (const control of panel.querySelectorAll('input, textarea, select, button')) {
          expect(control.matches(':disabled'), `${tab}: ${control.outerHTML}`).toBe(true);
        }
        unmount();
      }
    }
    editor({ canEdit: false });
    expect(screen.getByText('View only')).toBeTruthy();
  });

  it('opens the tab with a mistake, says what fits, and focuses the field', async () => {
    editor({ tab: 'benefits' });
    type('Most in a month', '5000');
    fireEvent.click(screen.getByRole('tab', { name: /^Review/ }));
    press('Save draft');
    const field = await screen.findByLabelText('Most in a month');
    expect(screen.getByRole('tab', { name: /^Benefits, 1 mistake/ })).toBeTruthy();
    expect(screen.getByText(/1 to 1,000/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(call).not.toHaveBeenCalled();
  });

  it('puts a refusal of the server on its field', async () => {
    call.mockImplementationOnce(() =>
      refuse(400, 'validation.failed', {
        fields: [{ path: 'entryConditions.items.0.value.amount', code: 'range' }],
      }),
    );
    editor({ tab: 'benefits' });
    type('From each seller over', '70');
    press('Save draft');
    const amount = await screen.findByLabelText('Amount');
    expect(amount.getAttribute('aria-invalid')).toBe('true');
  });

  it('shows a planned piece in the Add menu disabled, and one in the plan already too', () => {
    editor({ program: SELLER_PLANS, plan: SELLER_PLANS.plans[0]!, tab: 'benefits' });
    press('Add benefit');
    const commission = screen.getByRole('menuitem', { name: /Commission rate/ });
    expect(
      commission.getAttribute('aria-disabled') ?? commission.hasAttribute('disabled'),
    ).toBeTruthy();
    expect(commission.textContent).toContain('Not available yet');
    fireEvent.click(commission);
    expect(screen.queryByRole('group', { name: 'Commission rate' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: /Seller assistant/ }).textContent).toContain(
      'Already in this plan',
    );
    fireEvent.click(screen.getByRole('menuitem', { name: /Background removal/ }));
    expect(screen.getByRole('group', { name: 'Background removal' })).toBeTruthy();
  });

  it('draws a piece and a field type this panel has never seen', async () => {
    const library: Library = {
      ...LIBRARY,
      benefits: [
        ...LIBRARY.benefits,
        {
          key: 'gift.box',
          label: 'Gift box',
          audiences: ['buyer'],
          ownerModule: 'gifts',
          state: 'available',
          fields: [
            { name: 'boxes', label: 'Boxes', type: 'integer', unit: 'count', min: 1, max: 9 },
            { name: 'colour', label: 'Ribbon', type: 'colour-wheel' },
          ],
        },
      ],
    };
    const gold = plan(
      0x13,
      'Gold',
      2,
      content('Gold', {
        benefits: [
          { key: 'gift.box', value: { boxes: 2, colour: { hue: 7 } } },
          { key: 'moon.phase', value: { full: true } },
        ],
      }),
    );
    saves();
    editor({ library, plan: gold, tab: 'benefits' });
    expect(screen.getByText(/cannot change this setting/)).toBeTruthy();
    expect(screen.getByText(/no longer in the library/)).toBeTruthy();
    type('Boxes', '3');
    press('Save draft');
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(sentContent().benefits).toEqual([
      { key: 'gift.box', value: { boxes: 3, colour: { hue: 7 } } },
      { key: 'moon.phase', value: { full: true } },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove moon.phase' }));
    expect(screen.queryByRole('group', { name: 'moon.phase' })).toBeNull();
  });

  it('moves between tabs with the keyboard and keeps the tab in the address', () => {
    editor();
    const details = screen.getByRole('tab', { name: 'Details' });
    details.focus();
    fireEvent.keyDown(details, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Audience' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(window.location.search).toBe('?tab=audience');
    press('Next: Ways in');
    expect(screen.getByRole('switch', { name: 'By shopping' })).toBeTruthy();
  });

  it('turns a way in off without losing what was typed', async () => {
    saves();
    editor({ tab: 'ways-in' });
    fireEvent.click(screen.getByRole('switch', { name: 'Buy a pass' }));
    expect(screen.queryByLabelText('Price')).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'Buy a pass' }));
    expect(screen.getByLabelText<HTMLInputElement>('Price').value).toBe('99');
    fireEvent.click(screen.getByRole('switch', { name: 'Buy a pass' }));
    press('Save draft');
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(sentContent().offers).toEqual([]);
  });

  it('warns when the live version is newer than the draft', () => {
    editor({
      plan: { ...GOLD, live: { ...GOLD.live!, number: 4 } },
    });
    expect(screen.getByText(/made from version 3. Version 4 is live now/)).toBeTruthy();
  });

  it('sums the plan up and says what keeps it from going live', () => {
    editor({ tab: 'review' });
    expect(
      screen.getByText('Spend $500 in 90 days or 10 orders in 90 days, each from $30'),
    ).toBeTruthy();
    expect(screen.getByText('Over $79, 8 a month')).toBeTruthy();
    expect(screen.getByText('5% on Wednesday, up to $5 an order')).toBeTruthy();
    expect(
      screen.getByText(/Not available yet: Spend, Number of orders, Free delivery/),
    ).toBeTruthy();
    expect(screen.getByText('No name in: Persian, Arabic.')).toBeTruthy();
  });
});

describe('the one-page view of a program', () => {
  it('shows the levels in rank order with their numbers', () => {
    programPage(BUYER_CLUB);
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getByRole('link').textContent)).toEqual([
      'Bronze',
      'Silver',
      'Gold',
    ]);
    expect(rows[0]!.textContent).toContain('Everyone');
    expect(rows[1]!.textContent).toContain('Over $89');
    expect(rows[2]!.textContent).toContain('Below free delivery: 40% off');
  });

  it('edits the same draft as the plan page, in a drawer', async () => {
    saves();
    programPage(BUYER_CLUB);
    press('Edit Gold');
    const drawer = within(await screen.findByRole('dialog'));
    fireEvent.change(drawer.getByLabelText('From each seller over'), { target: { value: '75' } });
    fireEvent.click(drawer.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]![1]).toBe(`memberships/admin/plans/${GOLD.id}/draft`);
    // What the drawer does not show goes along unchanged.
    expect(sentContent().offers).toEqual(GOLD.draft!.content.offers);
    expect(sentContent().lifeCycle).toEqual(GOLD.draft!.content.lifeCycle);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('Over $75, 8 a month')).toBeTruthy();
  });

  it('keeps the drawer open on a stale save', async () => {
    call.mockImplementationOnce(() => refuse(409, 'memberships.conflict'));
    programPage(BUYER_CLUB);
    press('Edit Gold');
    const drawer = within(await screen.findByRole('dialog'));
    fireEvent.change(drawer.getByLabelText('From each seller over'), { target: { value: '75' } });
    fireEvent.click(drawer.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText(/Someone else saved this draft/)).toBeTruthy();
    expect(drawer.getByLabelText<HTMLInputElement>('From each seller over').value).toBe('75');
  });

  it('points to the plan page when the mistake is not in the drawer', async () => {
    const broken = {
      ...BUYER_CLUB,
      plans: [
        plan(
          0x13,
          'Gold',
          2,
          content('Gold', {
            lifeCycle: { lengthDays: 90, graceDays: 400, reminderDays: [] },
          }),
        ),
      ],
    };
    programPage(broken);
    press('Edit Gold');
    const drawer = within(await screen.findByRole('dialog'));
    fireEvent.change(drawer.getByLabelText('Name'), { target: { value: 'Gold plus' } });
    fireEvent.click(drawer.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByRole('link', { name: 'Open Gold' })).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('edits and adds a pass on the draft of its level', async () => {
    saves();
    programPage(BUYER_CLUB, true, 'passes');
    press('Edit Gold, $99');
    let drawer = within(await screen.findByRole('dialog'));
    expect(drawer.getByRole('group', { name: 'Coupons' })).toBeTruthy();
    fireEvent.change(drawer.getByLabelText('Price'), { target: { value: '89' } });
    fireEvent.click(drawer.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(sentContent().offers).toEqual([
      { kind: 'pass', price: aud(8_900), months: 12, trialDays: 0, capacity: null },
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    press('Add pass');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Gold' }));
    drawer = within(await screen.findByRole('dialog'));
    fireEvent.change(drawer.getByLabelText('Price'), { target: { value: '59' } });
    fireEvent.change(drawer.getByLabelText('Months'), { target: { value: '6' } });
    fireEvent.click(drawer.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(sentContent().offers).toHaveLength(2);
    expect(sentContent().offers[1]).toMatchObject({ price: aud(5_900), months: 6 });
  });

  it('has no edit control without the draft key', () => {
    programPage(BUYER_CLUB, false);
    expect(screen.queryByRole('button', { name: /edit|add/i })).toBeNull();
    expect(screen.getByText('View only')).toBeTruthy();
  });
});

describe('the lists and dialogs', () => {
  it('creates a program with a key made from its name, and opens it', async () => {
    call.mockResolvedValueOnce({ ok: true, body: { ...BUYER_CLUB, id: uuid(9) } } as never);
    show(<ProgramsList programs={PROGRAMS.programs} canEdit csrfToken="tok" />);
    press('New program');
    press('Create program');
    expect(call).not.toHaveBeenCalled();
    type('Name', 'Top Seller');
    fireEvent.click(screen.getByRole('radio', { name: 'Sellers' }));
    press('Create program');
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/memberships/programs/${uuid(9)}`));
    expect(call.mock.calls[0]!.slice(0, 3)).toEqual([
      'POST',
      'memberships/admin/programs',
      { key: 'top-seller', name: 'Top Seller', audience: 'seller' },
    ]);
  });

  it('says a key is taken on the key field', async () => {
    call.mockImplementationOnce(() =>
      refuse(400, 'validation.failed', { fields: [{ path: 'key', code: 'taken' }] }),
    );
    show(<PlansList programs={PROGRAMS.programs} nameMax={60} canEdit csrfToken="tok" />);
    press('Add plan to Buyer club');
    type('Name', 'Gold');
    fireEvent.change(screen.getByLabelText('Start from'), { target: { value: GOLD.id } });
    press('Create level');
    expect(await screen.findByText('This key is already used. Choose another.')).toBeTruthy();
    expect(call.mock.calls[0]![2]).toEqual({ key: 'gold', name: 'Gold', copyOf: GOLD.id });
    expect(push).not.toHaveBeenCalled();
  });

  it('offers nothing to add without the draft key', () => {
    show(<ProgramsList programs={PROGRAMS.programs} canEdit={false} csrfToken="tok" />);
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    show(<ProgramsList programs={[]} canEdit={false} csrfToken="tok" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('lists every piece with its bounds and the plans that use it', () => {
    show(<LibraryPage library={LIBRARY} programs={[BUYER_CLUB, SELLER_PLANS]} />);
    const row = screen.getByRole('row', { name: /^Free delivery/ });
    expect(row.textContent).toContain('Not available yet');
    expect(
      within(row)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Gold', 'Bronze', 'Silver']);
    expect(screen.getByRole('row', { name: /^Seller assistant/ }).textContent).toContain(
      'Available',
    );
  });
});
