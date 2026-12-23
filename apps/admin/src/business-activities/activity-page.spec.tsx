// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { expectToast } from '../../test/toast-spy.ts';
import { ActivityPage } from './activity-page.tsx';
import {
  departmentsOf,
  isInherited,
  sellerView,
  toggleBranch,
  unknownLinks,
} from './activity-tree.ts';
import type { ActivityBranch, ActivityRevision, ActivityRow, Locales } from './types.ts';

const push = vi.fn();
const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace, refresh: vi.fn() }),
}));

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const LOCALES: Locales = { default: 'en', supported: ['en', 'ar', 'fa'] };
const branch = (
  n: number,
  name: string,
  parent: number | null,
  over: Partial<ActivityBranch> = {},
): ActivityBranch => ({
  id: id(n),
  parentId: parent === null ? null : id(parent),
  depth: parent === null ? 0 : 1,
  name,
  categoryCount: 4,
  publishedProducts: 12,
  ...over,
});
const BRANCHES: ActivityBranch[] = [
  branch(101, 'Fresh', null),
  branch(102, 'Meat', 101),
  branch(103, 'Seafood', 101),
  branch(104, 'Pantry', null),
  branch(105, 'Spices', 104),
];
const activity = (over: Partial<ActivityRow> = {}): ActivityRow => ({
  id: id(1),
  code: 'butcher',
  status: 'active',
  names: { en: 'Butcher', ar: 'جزار' },
  description: null,
  categoryIds: [id(102), id(103)],
  createdAt: '2026-10-01T01:00:00.000Z',
  updatedAt: '2026-10-14T01:00:00.000Z',
  version: 3,
  ...over,
});
const REACH = {
  reach: {
    departments: 1,
    categories: 2,
    productCategories: 7,
    publishedProducts: 40,
    platformProducts: 25,
  },
  removed: null,
};
const REVISION: ActivityRevision = {
  no: 2,
  action: 'edited',
  at: '2026-12-18T01:00:00.000Z',
  by: { kind: 'member', displayName: 'Sara Admin' },
  reason: null,
  changes: [{ group: 'added', field: 'category', categoryId: id(103), categoryName: 'Seafood' }],
};

type Handler = ApiResult<unknown> | ((body: unknown, path: string) => ApiResult<unknown>);
const ok = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });
const refuse = (status: number, code: string, details?: object): ApiResult<unknown> => ({
  ok: false,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});

/** Answers by `METHOD path`: the longest registered prefix of the call wins. */
function serve(routes: Record<string, Handler>) {
  call.mockImplementation((method, path, body) => {
    const key = `${method} ${path}`;
    const hit = Object.keys(routes)
      .filter((route) => key.startsWith(route))
      .sort((a, b) => b.length - a.length)[0];
    const handler = hit === undefined ? undefined : routes[hit];
    if (handler === undefined) throw new Error(`unexpected call ${key}`);
    return Promise.resolve(
      (typeof handler === 'function' ? handler(body, path) : handler) as never,
    );
  });
}
const API = 'catalog/admin/business-activities';
const base = (one: ActivityRow | null = activity()) => ({
  [`GET ${API}/category-tree`]: ok({ branches: BRANCHES, locales: LOCALES }),
  [`GET ${API}/reach`]: ok(REACH),
  ...(one === null
    ? {}
    : {
        [`GET ${API}/${one.id}`]: ok({ activity: one }),
        [`GET ${API}/${one.id}/impact`]: ok({
          impact: {
            sellerCount: 0,
            mainSellerCount: 0,
            productCount: 3,
            replacementRequired: false,
          },
        }),
        [`GET ${API}/${one.id}/revisions`]: ok({ items: [REVISION], next: null }),
        'POST sellers/admin/sellers/list': ok({ items: [], total: 0 }),
      }),
});
const calls = (method: string, prefix: string) =>
  call.mock.calls.filter(([m, path]) => m === method && path.startsWith(prefix));

function mount(activityId: string | null = id(1), canEdit = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ActivityPage activityId={activityId} canEdit={canEdit} canSeeSellers csrfToken="csrf-1" />
    </NextIntlClientProvider>,
  );
}

describe('the business activity page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  });
  afterEach(cleanup);

  it('creates an activity with a second language and a whole department, then opens its page', async () => {
    serve({
      ...base(null),
      [`POST ${API}`]: ok({ activity: activity({ id: id(9), names: { en: 'Fishmonger' } }) }),
    });
    mount(null);
    fireEvent.change(await screen.findByLabelText('English (required)'), {
      target: { value: 'Fishmonger' },
    });
    expect(screen.getByLabelText('Code').getAttribute('placeholder')).toBe('fishmonger');
    // A new activity has no Active switch, no History and no Sellers card.
    expect(screen.queryByRole('switch', { name: 'Active' })).toBeNull();
    expect(screen.queryByText('History')).toBeNull();
    fireEvent.click(screen.getByRole('combobox', { name: 'Add language' }));
    fireEvent.click(await screen.findByRole('option', { name: /Arabic/ }));
    fireEvent.change(screen.getByLabelText('Arabic'), { target: { value: 'سماك' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Fresh' }));
    // The live Reach preview follows the ticks.
    await waitFor(() =>
      expect(calls('GET', `${API}/reach?categoryIds=${id(101)}`)).not.toHaveLength(0),
    );
    expect((await screen.findAllByText('40')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Create activity' }));
    await expectToast('Fishmonger was created.');
    expect(calls('POST', API)[0]?.[2]).toEqual({
      names: { en: 'Fishmonger', ar: 'سماك' },
      description: null,
      categoryIds: [id(101)],
      reviewChecklist: [],
    });
    expect(replace).toHaveBeenCalledWith(`/catalog/business-activities/${id(9)}`);
  });

  it('needs the default language name before it sends anything', async () => {
    serve(base(null));
    mount(null);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Pantry' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create activity' }));
    expect(await screen.findByText('Enter a name.')).toBeTruthy();
    expect(calls('POST', API)).toHaveLength(0);
  });

  it('shows the saved activity: fixed code, names, ticked branches, reach, sellers and history', async () => {
    serve(base());
    mount();
    expect(await screen.findByRole('heading', { name: 'Butcher' })).toBeTruthy();
    const code = screen.getByLabelText<HTMLInputElement>('Code');
    expect(code.readOnly).toBe(true);
    expect(code.value).toBe('butcher');
    expect(screen.getByLabelText<HTMLInputElement>('Arabic').value).toBe('جزار');
    expect(screen.getByRole('switch', { name: 'Active' })).toBeTruthy();
    // A department with ticked categories starts open.
    expect(screen.getByRole('button', { name: 'Hide the categories of Fresh' })).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Meat' }).checked).toBe(true);
    expect(await screen.findByText('Revision 2')).toBeTruthy();
    expect(await screen.findByText('No seller carries this activity.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View sellers' }).getAttribute('href')).toBe(
      `/sellers?activity=${encodeURIComponent(id(1))}`,
    );
    // Active activities cannot be deleted.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Delete' }).disabled).toBe(true);
  });

  it('sends the CSRF token with the seller sample, a read the API takes as a POST', async () => {
    serve(base());
    mount();
    expect(await screen.findByText('No seller carries this activity.')).toBeTruthy();
    const [sample] = calls('POST', 'sellers/admin/sellers/list');
    expect(sample?.[3]).toBe('csrf-1');
  });

  it('marks the categories of a ticked department as included and keeps them fixed', async () => {
    serve(base(activity({ categoryIds: [id(101)] })));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Show the categories of Fresh' }));
    const meat = screen.getByRole<HTMLInputElement>('checkbox', {
      name: 'Meat (included with its department)',
    });
    expect(meat.checked).toBe(true);
    expect(meat.disabled).toBe(true);
  });

  it('asks before a save that takes categories away, and saves with the version seen', async () => {
    serve({
      ...base(),
      [`GET ${API}/reach`]: (_body, path) =>
        ok(
          path.includes(id(103))
            ? REACH
            : {
                ...REACH,
                removed: {
                  categories: 1,
                  publishedProducts: 5,
                  sellerCount: 2,
                  mainSellerCount: 1,
                },
              },
        ),
      [`PUT ${API}/${id(1)}`]: ok({ activity: activity({ categoryIds: [id(102)], version: 4 }) }),
    });
    mount();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Seafood' }));
    const removal =
      'Removing categories takes 1 category and 5 published products out of reach for 2 sellers.';
    expect(await screen.findByText(removal)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove categories?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await expectToast('Butcher was saved.');
    const put = calls('PUT', `${API}/${id(1)}`)[0];
    expect(put?.[2]).toMatchObject({ version: 3, status: 'active', categoryIds: [id(102)] });
    expect(put?.[2]).not.toHaveProperty('code');
  });

  it('turning Active off saves the rest as active, then opens the deactivate dialog', async () => {
    serve({
      ...base(),
      [`PUT ${API}/${id(1)}`]: ok({ activity: activity({ version: 4 }) }),
      [`GET ${API}?status=active`]: ok({ items: [], locales: LOCALES }),
    });
    mount();
    fireEvent.click(await screen.findByRole('switch', { name: 'Active' }));
    expect(
      screen.getByText(
        'Turning Active off saves your other changes first, then asks where its sellers move.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save…' }));
    expect(await screen.findByRole('dialog', { name: 'Deactivate Butcher?' })).toBeTruthy();
    expect(calls('PUT', `${API}/${id(1)}`)[0]?.[2]).toMatchObject({ status: 'active' });
  });

  it('still asks about removed categories when Active is turned off in the same save', async () => {
    serve({
      ...base(),
      [`GET ${API}/reach`]: (_body, path) =>
        ok(
          path.includes(id(103))
            ? REACH
            : {
                ...REACH,
                removed: {
                  categories: 1,
                  publishedProducts: 5,
                  sellerCount: 2,
                  mainSellerCount: 1,
                },
              },
        ),
      [`PUT ${API}/${id(1)}`]: ok({ activity: activity({ categoryIds: [id(102)], version: 4 }) }),
      [`GET ${API}?status=active`]: ok({ items: [], locales: LOCALES }),
    });
    mount();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Seafood' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Active' }));
    await screen.findByText(/out of reach for 2 sellers/);
    fireEvent.click(screen.getByRole('button', { name: 'Save…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove categories?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('dialog', { name: 'Deactivate Butcher?' })).toBeTruthy();
  });

  it('says when the activity changed meanwhile and reloads it', async () => {
    serve({
      ...base(),
      [`PUT ${API}/${id(1)}`]: refuse(409, 'conflict.stale'),
    });
    mount();
    fireEvent.change(await screen.findByLabelText(/Short description/), {
      target: { value: 'Fresh meat' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(calls('GET', `${API}/${id(1)}`).length).toBeGreaterThan(1));
  });

  it('shows the refusal of a certification claim at the name it came from', async () => {
    serve({
      ...base(null),
      [`POST ${API}`]: refuse(422, 'business-activity.claim-word', {
        fields: [{ path: 'names.en', code: 'claim-word' }],
      }),
    });
    mount(null);
    fireEvent.change(await screen.findByLabelText('English (required)'), {
      target: { value: 'X' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create activity' }));
    expect(
      await screen.findByText('Names cannot claim a certification such as halal.'),
    ).toBeTruthy();
  });

  it('edits the review checklist: keeps item ids, sends new items, drops blank rows (phase 5)', async () => {
    const saved = activity({
      reviewChecklist: [
        { id: id(201), text: 'Food business registration seen' },
        { id: id(202), text: 'Cold room photo seen' },
      ],
    });
    serve({
      ...base(saved),
      [`PUT ${API}/${id(1)}`]: (body) =>
        ok({
          activity: activity({
            version: 4,
            reviewChecklist: (
              body as { reviewChecklist: { id?: string; text: string }[] }
            ).reviewChecklist.map((item, n) => ({ id: item.id ?? id(299 - n), text: item.text })),
          }),
        }),
    });
    mount();
    const card = (await screen.findByRole('heading', { name: 'Review checklist' })).closest(
      'section, div',
    ) as HTMLElement;
    expect(screen.getByLabelText<HTMLInputElement>('Item 1').value).toBe(
      'Food business registration seen',
    );
    expect(within(card.parentElement ?? card).getByText('2 of 10 items')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Move item 2 up' }));
    fireEvent.change(screen.getByLabelText('Item 1'), { target: { value: 'Cold room checked' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    fireEvent.change(screen.getByLabelText('Item 3'), { target: { value: 'ABN matches' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await expectToast('Butcher was saved.');
    expect(calls('PUT', `${API}/${id(1)}`)[0]?.[2]).toMatchObject({
      version: 3,
      reviewChecklist: [
        { id: id(202), text: 'Cold room checked' },
        { id: id(201), text: 'Food business registration seen' },
        { text: 'ABN matches' },
      ],
    });
  });

  it('refuses a duplicate checklist item before sending, and shows a claim word at its row', async () => {
    serve({
      ...base(),
      [`PUT ${API}/${id(1)}`]: refuse(422, 'business-activity.claim-word', {
        fields: [{ path: 'reviewChecklist.1.text', code: 'claim-word' }],
      }),
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Add item' }));
    fireEvent.change(screen.getByLabelText('Item 1'), { target: { value: 'Licence seen' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    fireEvent.change(screen.getByLabelText('Item 2'), { target: { value: 'licence SEEN' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('This item is already on the checklist.')).toBeTruthy();
    expect(calls('PUT', `${API}/${id(1)}`)).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Item 2'), { target: { value: 'Halal seen' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(
      await screen.findByText('A checklist item cannot claim a certification such as halal.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Item 2').getAttribute('aria-invalid')).toBe('true');
  });

  it('words checklist changes in the history under Review checklist', async () => {
    serve({
      ...base(),
      [`GET ${API}/${id(1)}/revisions`]: ok({
        items: [
          {
            ...REVISION,
            changes: [
              {
                group: 'added',
                field: 'checklist-item',
                itemId: id(201),
                before: null,
                after: 'Licence seen',
              },
              {
                group: 'changed',
                field: 'checklist-item',
                itemId: id(202),
                before: 'Old',
                after: 'New',
              },
            ],
          },
        ],
        next: null,
      }),
    });
    mount();
    expect(await screen.findByText('Checklist item added')).toBeTruthy();
    expect(screen.getByText('Checklist item changed')).toBeTruthy();
    expect(screen.getByText('New')).toBeTruthy();
  });

  it('gives a reader the page with no way to change it', async () => {
    serve(base());
    mount(id(1), false);
    const name = await screen.findByLabelText<HTMLInputElement>('English (required)');
    expect(name.readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(screen.getByRole<HTMLInputElement>('switch', { name: 'Active' }).disabled).toBe(true);
    expect(calls('GET', `${API}/${id(1)}/impact`)).toHaveLength(0);
  });

  it('says so when the activity no longer exists', async () => {
    serve({ ...base(null), [`GET ${API}/${id(1)}`]: refuse(404, 'not-found') });
    mount();
    expect(await screen.findByText(/This business activity no longer exists/)).toBeTruthy();
  });

  it('previews what a seller with these categories can pick', async () => {
    serve(base(activity({ categoryIds: [id(104), id(102)] })));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Preview as seller' }));
    const dialog = await screen.findByRole('dialog', { name: 'What a seller sees' });
    expect(within(dialog).getByText('Pantry')).toBeTruthy();
    expect(within(dialog).getByText('Spices')).toBeTruthy();
    expect(within(dialog).getByText('Meat')).toBeTruthy();
    expect(within(dialog).queryByText('Seafood')).toBeNull();
  });
});

describe('the activity tree helpers', () => {
  it('drops a department’s ticked categories when the department is ticked', () => {
    expect(toggleBranch([id(102), id(105)], BRANCHES, id(101), true)).toEqual([id(105), id(101)]);
  });

  it('keeps an inherited category fixed and clears a tick', () => {
    expect(toggleBranch([id(101)], BRANCHES, id(102), false)).toEqual([id(101)]);
    expect(isInherited(BRANCHES[1]!, new Set([id(101)]))).toBe(true);
    expect(toggleBranch([id(102)], BRANCHES, id(102), false)).toEqual([]);
  });

  it('searches names without case or accents and keeps the department as heading', () => {
    const found = departmentsOf([...BRANCHES, branch(106, 'Épices fines', 104)], 'epices');
    expect(found.map((entry) => entry.department.name)).toEqual(['Pantry']);
    expect(found[0]?.children.map((child) => child.name)).toEqual(['Épices fines']);
  });

  it('builds the seller view and finds links that are no longer live branches', () => {
    const view = sellerView(BRANCHES, [id(104), id(103)]);
    expect(view.map((entry) => entry.children.map((child) => child.name))).toEqual([
      ['Seafood'],
      ['Spices'],
    ]);
    expect(unknownLinks(BRANCHES, [id(101), id(999)])).toEqual([id(999)]);
  });
});
