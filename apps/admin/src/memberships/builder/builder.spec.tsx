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
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }));

import { callApi } from '../../api/client.ts';
import { StepUpProvider } from '../../step-up/step-up.tsx';
import { keyOf } from './create-dialogs.tsx';
import { contentOf, formOf, reminderDaysOf, unitsOf } from './draft-form.ts';
import { LibraryPage } from './library-page.tsx';
import { PlanEditor } from './plan-editor.tsx';
import { ProgramPage } from './program-page.tsx';
import { PlansList, ProgramsList } from './programs-list.tsx';
import { dayFrom } from './publish-dialog.tsx';
import type {
  BuilderPlan,
  Library,
  PlanContent,
  PlanSchedule,
  PlanVersions,
  Program,
  PublishCheck,
} from './types.ts';
import { agree } from '../../../test/confirm-question.ts';

const call = vi.mocked(callApi);
const GOLD = BUYER_CLUB.plans.find((each) => each.name === 'Gold')!;
const refuse = (status: number, code: string, details?: object) =>
  Promise.resolve({ ok: false, failure: { status, code, message: '', details } } as never);

const show = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <StepUpProvider>{node}</StepUpProvider>
      <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
    </NextIntlClientProvider>,
  );
const editor = (
  over: {
    readonly plan?: BuilderPlan;
    readonly program?: Program;
    readonly library?: Library;
    readonly canEdit?: boolean;
    readonly canPublish?: boolean;
    readonly schedule?: PlanSchedule;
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
      canPublish={over.canPublish ?? true}
      schedule={over.schedule ?? null}
      csrfToken="tok"
      zone="Australia/Brisbane"
      initialTab={over.tab ?? null}
    />,
  );
const programPage = (
  program: Program,
  canEdit = true,
  tab: string | null = null,
  canPublish = true,
) =>
  show(
    <ProgramPage
      program={program}
      library={LIBRARY}
      refs={REFS}
      canEdit={canEdit}
      canPublish={canPublish}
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
  refresh.mockReset();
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
  it('saves the whole draft at the version seen, and publishes only a saved draft', async () => {
    saves();
    editor({ tab: 'benefits' });
    expect(screen.getByText('Draft saved. Live version: 3, since 1 Dec 2026.')).toBeTruthy();
    const publish = screen.getByRole<HTMLButtonElement>('button', { name: 'Publish' });
    expect(publish.disabled).toBe(false);
    type('From each seller over', '69.50');
    expect(publish.disabled).toBe(true);
    press('Save draft');
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]!.slice(0, 2)).toEqual([
      'PUT',
      `memberships/admin/plans/${GOLD.id}/draft`,
    ]);
    expect(call.mock.calls[0]![2]).toMatchObject({ version: 4 });
    expect(call.mock.calls[0]![3]).toBe('tok');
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
    await agree();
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

const answers = (byPath: Readonly<Record<string, unknown>>) =>
  call.mockImplementation((_method, path) => {
    const key = Object.keys(byPath).find((each) => path.includes(each));
    if (key === undefined) throw new Error(`no answer for ${path}`);
    const body = byPath[key];
    return (body instanceof Promise ? body : Promise.resolve({ ok: true, body })) as never;
  });
const CHECK: PublishCheck = {
  draftVersion: 4,
  baseNumber: 3,
  draftIsOld: false,
  conflicts: [],
  changes: [
    {
      part: 'benefits',
      key: 'delivery.free',
      before: { minimum: aud(7_900), perMonth: 8 },
      after: { minimum: aud(6_900), perMonth: 8 },
      better: true,
      worse: false,
    },
    { part: 'lifeCycle', key: 'graceDays', before: 14, after: 7, better: false, worse: true },
    {
      part: 'lifeCycle',
      key: 'reminderDays',
      before: [30, 7],
      after: [],
      better: false,
      worse: false,
    },
  ],
  members: 58,
  everyoneElse: false,
  noticeDays: 30,
  earliestStart: null,
  timeZone: 'Australia/Brisbane',
  canApplyToMembers: true,
  reviewed: false,
  schedule: null,
};
const SCHEDULE: PlanSchedule = {
  id: uuid(0x90),
  state: 'scheduled',
  startsAt: '2027-01-31T14:00:00.000Z',
  endsAt: '2027-02-28T14:00:00.000Z',
  baseNumber: 3,
  publishedNumber: null,
  reason: 'February',
  applyNowToMembers: false,
  versionId: uuid(0x91),
};
const sentTo = (part: string) => call.mock.calls.filter(([, path]) => path.includes(part));

describe('publishing a plan', () => {
  it('shows what changes and publishes the reviewed draft now, with a reason', async () => {
    answers({
      'publish-check': CHECK,
      '/publish': { publishedNumber: 4, schedule: null, request: { id: uuid(0x99), number: 12 } },
    });
    editor();
    press('Publish');
    const dialog = await screen.findByRole('dialog', { name: 'Publish Gold' });
    await within(dialog).findByText('Changes from version 3');
    expect(within(dialog).getByText('Better for members')).toBeTruthy();
    expect(within(dialog).getByText('Worse for members')).toBeTruthy();
    expect(within(dialog).getByText(/^14 days to/)).toBeTruthy();
    expect(within(dialog).getByText(/^30, 7 to/)).toBeTruthy();
    expect(within(dialog).getByText(/58 members are on this plan/)).toBeTruthy();
    const go = within(dialog).getByRole('button', { name: 'Publish' });
    fireEvent.click(go);
    expect(within(dialog).getByText('Enter a reason of 1 to 500 characters.')).toBeTruthy();
    expect(sentTo('/publish')).toHaveLength(1);
    type('Reason', ' Winter offer ');
    fireEvent.click(within(dialog).getByLabelText("Give it to today's members now"));
    fireEvent.click(go);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(call.mock.calls.at(-1)).toEqual([
      'POST',
      `memberships/admin/plans/${GOLD.id}/publish`,
      {
        draftVersion: 4,
        startsAt: null,
        endsAt: null,
        reason: 'Winter offer',
        applyNowToMembers: true,
      },
      'tok',
    ]);
    // The program is off: the version is published, not in force.
    expect(
      screen.getByText(
        'Version 4 is published. Members get it when the program is on. SR-12 was opened for a second person.',
      ),
    ).toBeTruthy();
  });

  it('asks the two-step code in place and then publishes the same thing', async () => {
    let verified = false;
    call.mockImplementation((_method, path) => {
      if (path.includes('publish-check'))
        return Promise.resolve({ ok: true, body: CHECK } as never);
      if (!path.endsWith('/publish')) {
        verified = true;
        return Promise.resolve({ ok: true, body: { code: 'step-up-verified' } } as never);
      }
      return verified
        ? Promise.resolve({
            ok: true,
            body: { publishedNumber: 4, schedule: null, request: null },
          } as never)
        : refuse(403, 'second-factor.required', { actionKey: 'memberships.plan.change' });
    });
    editor();
    press('Publish');
    const dialog = await screen.findByRole('dialog', { name: 'Publish Gold' });
    await within(dialog).findByText('Changes from version 3');
    type('Reason', 'Winter offer');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    const digits = await screen.findAllByRole('textbox', { name: /Digit \d of 6/ });
    fireEvent.paste(digits[0]!, { clipboardData: { getData: () => '123456' } });
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    const tries = call.mock.calls.filter(([, path]) => path.endsWith('/publish'));
    expect(tries).toHaveLength(2);
    expect(tries[1]).toEqual(tries[0]);
  });

  it('starts a change that is worse for members after the notice, with a return', async () => {
    answers({
      'publish-check': {
        ...CHECK,
        earliestStart: '2027-01-23T05:10:00Z',
        canApplyToMembers: false,
      },
      '/publish': { publishedNumber: null, schedule: SCHEDULE, request: null },
    });
    editor();
    press('Publish');
    const starts = await screen.findByLabelText<HTMLInputElement>('Starts');
    expect(starts.value).toBe('2027-01-24T00:00');
    expect(screen.getByLabelText<HTMLInputElement>('Now').disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Go back to version 3 later'));
    type('Reason', 'February');
    press('Schedule');
    expect(screen.getByText('Choose a date and time.')).toBeTruthy();
    type('Goes back on', '2027-03-01T00:00');
    press('Schedule');
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(call.mock.calls.at(-1)![2]).toEqual({
      draftVersion: 4,
      startsAt: '2027-01-24T00:00',
      endsAt: '2027-03-01T00:00',
      reason: 'February',
      applyNowToMembers: false,
    });
  });

  it('takes the first whole day at or after the notice, in the zone of the program', () => {
    expect(dayFrom('2027-01-22T14:00:00Z', 'Australia/Brisbane')).toBe('2027-01-23T00:00');
    expect(dayFrom('2027-01-22T14:01:00Z', 'Australia/Brisbane')).toBe('2027-01-24T00:00');
    expect(dayFrom('2027-01-31T23:00:00Z', 'UTC')).toBe('2027-02-01T00:00');
  });

  it('names what stops it and cannot be pressed', async () => {
    answers({
      'publish-check': {
        ...CHECK,
        draftIsOld: true,
        conflicts: [
          { code: 'benefit-planned', blocking: true, planId: GOLD.id, path: 'benefits.0' },
          { code: 'benefit-planned', blocking: true, planId: GOLD.id, path: 'benefits.1' },
          { code: 'moon-phase', blocking: false, planId: GOLD.id },
        ],
      },
    });
    editor();
    press('Publish');
    const dialog = await screen.findByRole('dialog', { name: 'Publish Gold' });
    expect(
      await within(dialog).findAllByText('Gold has a benefit that is not available yet.'),
    ).toHaveLength(1);
    expect(within(dialog).getByText('Gold has something that stops it.')).toBeTruthy();
    expect(
      within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Publish' }).disabled,
    ).toBe(true);
  });

  it('shows the refusals of the server beside their fields, and reloads a moved draft', async () => {
    answers({
      'publish-check': CHECK,
      '/publish': refuse(400, 'validation.failed', {
        fields: [{ path: 'startsAt', code: 'too-soon' }],
      }),
    });
    editor();
    press('Publish');
    fireEvent.click(await screen.findByLabelText('At a set time'));
    type('Starts', '2026-01-01T00:00');
    type('Reason', 'x');
    press('Schedule');
    expect(await screen.findByText('Choose a later time.')).toBeTruthy();
    answers({ '/publish': refuse(409, 'memberships.conflict') });
    press('Schedule');
    fireEvent.click(await screen.findByRole('button', { name: 'Load the latest' }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('is only for admins with the manage key, and never for a plan without a draft', () => {
    editor({ canPublish: false });
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    cleanup();
    editor({ plan: { ...GOLD, draft: null } });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Publish' }).disabled).toBe(true);
  });

  it('shows an open schedule and takes it back', async () => {
    answers({ '/schedule/cancel': null });
    editor({ schedule: SCHEDULE });
    expect(
      screen.getByText(/A new version starts on 1 Feb 2027.*Version 3 comes back on 1 Mar 2027/),
    ).toBeTruthy();
    press('Cancel schedule');
    const dialog = screen.getByRole('dialog', { name: 'Cancel this schedule?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel schedule' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(call.mock.calls[0]).toEqual([
      'POST',
      `memberships/admin/plans/${GOLD.id}/schedule/cancel`,
      { scheduleId: SCHEDULE.id },
      'tok',
    ]);
    cleanup();
    editor({ schedule: { ...SCHEDULE, state: 'live', publishedNumber: 4 } });
    expect(screen.getByText(/^Version 4 is live until 1 Mar 2027/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel schedule' })).toBeNull();
  });
});

describe('the versions of a plan', () => {
  const VERSIONS: PlanVersions = {
    planId: GOLD.id,
    programId: BUYER_CLUB.id,
    liveNumber: 3,
    draftId: uuid(0x80),
    draftVersion: 4,
    versions: [3, 2].map((number) => ({
      id: uuid(0x80 + number),
      number,
      publishedAt: '2026-12-01T00:00:00.000Z',
      reason: number === 2 ? 'Spring' : null,
      applyNowToMembers: false,
    })),
    schedule: null,
  };

  it('compares a version with the draft, and any two', async () => {
    answers({ '/versions/compare': { changes: CHECK.changes }, [`${GOLD.id}/versions`]: VERSIONS });
    editor();
    press('Versions');
    fireEvent.click(await screen.findByRole('button', { name: 'Compare version 2' }));
    await screen.findByText(/^14 days to/);
    expect(call.mock.calls.at(-1)![1]).toBe(
      `memberships/admin/versions/compare?a=${uuid(0x82)}&b=${uuid(0x80)}`,
    );
    type('To', uuid(0x83));
    await waitFor(() =>
      expect(call.mock.calls.at(-1)![1]).toBe(
        `memberships/admin/versions/compare?a=${uuid(0x82)}&b=${uuid(0x83)}`,
      ),
    );
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLSelectElement>('To').disabled).toBe(false),
    );
    type('To', uuid(0x82));
    expect(await screen.findByText('Nothing changes.')).toBeTruthy();
  });

  it('makes a version the draft after a confirmation, at the draft it saw', async () => {
    answers({ '/restore': GOLD, [`${GOLD.id}/versions`]: VERSIONS });
    editor();
    press('Versions');
    fireEvent.click(await screen.findByRole('button', { name: 'Make version 2 the draft' }));
    expect(screen.getByText(/It replaces the draft you have now/)).toBeTruthy();
    press('Make it the draft');
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(call.mock.calls.at(-1)).toEqual([
      'POST',
      `memberships/admin/versions/${uuid(0x82)}/restore`,
      { draftVersion: 4 },
      'tok',
    ]);
  });
});

describe('the estimate', () => {
  it('sends the typed numbers and shows both versions, with a warning below zero', async () => {
    const estimate = {
      commissionMinor: 150_000,
      deliveryMinor: 180_000,
      creditMinor: 0,
      couponsMinor: 0,
      resultMinor: -30_000,
    };
    answers({
      '/estimate': {
        currency: 'AUD',
        draft: estimate,
        live: { ...estimate, deliveryMinor: 0, resultMinor: 150_000 },
      },
    });
    editor({ tab: 'review' });
    press('Estimate');
    expect(screen.getAllByText('Enter a number that fits.')).toHaveLength(5);
    type('Members on the plan', '100');
    type('Orders a month, all together', '150');
    type('Average order ($)', '100');
    type('Cost of one delivery ($)', '12.50');
    type('Commission (%)', '16.5');
    press('Estimate');
    expect(await screen.findByText(/Our share is below zero/)).toBeTruthy();
    expect(call.mock.calls[0]![2]).toEqual({
      assumptions: {
        members: 100,
        ordersPerMonth: 150,
        averageOrderMinor: 10_000,
        deliveryCostMinor: 1_250,
        commissionBps: 1_650,
      },
    });
    expect(screen.getByText('-$300')).toBeTruthy();
    expect(screen.getByText('Assumed')).toBeTruthy();
  });
});

describe('the switch of a program', () => {
  it('turns a program on with a reason, at the version seen', async () => {
    answers({
      '/status': { id: BUYER_CLUB.id, status: 'on', version: 2, request: null },
    });
    programPage(BUYER_CLUB);
    fireEvent.click(screen.getByRole('switch', { name: 'Program is on' }));
    press('Turn on');
    expect(call).not.toHaveBeenCalled();
    type('Reason', 'Open the club');
    press('Turn on');
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Program is on' }).ariaChecked ?? '').toBe('true'),
    );
    expect(call.mock.calls[0]).toEqual([
      'POST',
      `memberships/admin/programs/${BUYER_CLUB.id}/status`,
      { status: 'on', version: 1, reason: 'Open the club' },
      'tok',
    ]);
  });

  it('lists why it cannot be turned on, and is not there without the manage key', async () => {
    call.mockImplementation(() =>
      refuse(409, 'memberships.plan-conflicts', {
        conflicts: [{ code: 'offer-planned', blocking: true, planId: GOLD.id }],
      }),
    );
    programPage(BUYER_CLUB);
    fireEvent.click(screen.getByRole('switch', { name: 'Program is on' }));
    type('Reason', 'Open');
    press('Turn on');
    expect(await screen.findByText(/^Gold has a price or an invite/)).toBeTruthy();
    cleanup();
    programPage(BUYER_CLUB, true, null, false);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText('Off')).toBeTruthy();
  });
});
