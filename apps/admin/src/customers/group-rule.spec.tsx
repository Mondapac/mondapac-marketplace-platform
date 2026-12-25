// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { CustomersBulk } from './customers-bulk.tsx';
import { GroupDialog } from './group-dialog.tsx';
import { GroupMembersDialog } from './group-members-dialog.tsx';
import { GroupPage } from './group-page.tsx';
import type { STARTING_POINTS } from './group-rule.ts';
import {
  EMPTY_RULE_FORM,
  formOfStart,
  readRuleForm,
  ruleFormOf,
  ruleKey,
  type GroupRule,
  type RuleForm,
} from './group-rule.ts';
import type { CustomerGroup } from './groups-types.ts';
import { DEFAULT_QUERY } from './list-types.ts';

// Groups with conditions (marketing plan PR 5.2): the form, the count before saving, and that no
// member of such a group is added or removed by hand.

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <StepUpProvider>{node}</StepUpProvider>
  </NextIntlClientProvider>
);
const ok = (body: unknown): ApiResult<never> => ({ ok: true, status: 200, body: body as never });
const refused = (status: number, code: string): ApiResult<never> => ({
  ok: false,
  failure: { status, code },
});

const G = '0190a000-0000-7000-8000-0000000000b1';
const CATEGORY = '0190a000-0000-7000-8000-0000000000c1';
const VIEW = 'customers.customers.view';
const MANAGE = 'customers.groups.manage';
const SELLERS = 'sellers.seller.view';
const NONE: GroupRule = {
  v: 1,
  orders: null,
  recentOrders: null,
  lastOrder: null,
  areas: null,
  categories: null,
};
const LOYAL: GroupRule = { ...NONE, recentOrders: { min: 3, days: 90 } };
const group = (over: Partial<CustomerGroup> = {}): CustomerGroup => ({
  groupId: G,
  name: 'Loyal',
  description: null,
  kind: 'rule',
  rule: LOYAL,
  archived: false,
  archivedAt: null,
  memberCount: 12,
  createdByAccountId: 'admin-1',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  version: 3,
  ...over,
});

let preview: () => Promise<ApiResult<never>>;
beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  preview = () => Promise.resolve(ok({ count: 41 }));
  call.mockImplementation((method, path) => {
    if (path === 'customers/admin/groups/preview') return preview();
    if (path === 'catalog/categories') {
      return Promise.resolve(
        ok({
          categories: [
            { id: CATEGORY, parentId: null, name: 'Bakery', slug: 'bakery', inMenu: true },
          ],
        }),
      );
    }
    if (path.startsWith('sellers/admin/service-areas')) {
      return Promise.resolve(
        ok({
          defaultLanguage: 'en',
          areas: [{ code: 'logan', names: { en: { name: 'Logan' } }, region: null }],
        }),
      );
    }
    if (path === `customers/admin/groups/${G}` && method === 'GET') {
      return Promise.resolve(
        ok(
          group({
            rule: {
              ...LOYAL,
              areas: { codes: ['logan', 'gone'], days: 30 },
              categories: { ids: [CATEGORY], days: 180 },
            },
          }),
        ),
      );
    }
    if (path.startsWith('customers/admin/groups') && method !== 'GET') {
      return Promise.resolve(ok(group()));
    }
    return Promise.resolve(refused(404, 'unknown'));
  });
});
afterEach(cleanup);

const sent = (method: string, path: string) =>
  call.mock.calls.filter((each) => each[0] === method && each[1] === path);

describe('the conditions form', () => {
  const read = (over: Partial<RuleForm>) => readRuleForm({ ...EMPTY_RULE_FORM, ...over });

  it('fills in the groups of the marketing plan', () => {
    const ruleOf = (point: (typeof STARTING_POINTS)[number]) => readRuleForm(formOfStart(point));
    expect(ruleOf('newcomer')).toEqual({
      ok: true,
      rule: { ...NONE, orders: { min: null, max: 0 } },
    });
    expect(ruleOf('bought-once')).toEqual({
      ok: true,
      rule: {
        ...NONE,
        orders: { min: 1, max: 1 },
        lastOrder: { olderThanDays: 14, withinDays: null },
      },
    });
    expect(ruleOf('loyal')).toEqual({ ok: true, rule: LOYAL });
    expect(ruleOf('leaving')).toEqual({
      ok: true,
      rule: { ...NONE, lastOrder: { olderThanDays: 60, withinDays: null } },
    });
    expect(ruleOf('region')).toEqual({ ok: false, errors: { areaCodes: 'pick' } });
    expect(ruleOf('category')).toEqual({ ok: false, errors: { categoryIds: 'pick' } });
  });

  it('says what is wrong with each field, and ignores a condition that is off', () => {
    const on = { ...EMPTY_RULE_FORM.on };
    expect(read({})).toEqual({ ok: false, errors: { on: 'none-on' } });
    expect(read({ on: { ...on, orders: true } })).toEqual({
      ok: false,
      errors: { ordersMin: 'one-of' },
    });
    expect(read({ on: { ...on, orders: true }, ordersMin: '0' })).toEqual({
      ok: false,
      errors: { ordersMin: 'range' },
    });
    expect(read({ on: { ...on, orders: true }, ordersMin: '3', ordersMax: '2' })).toEqual({
      ok: false,
      errors: { ordersMax: 'below' },
    });
    expect(read({ on: { ...on, recentOrders: true }, recentMin: '21', recentDays: '1.5' })).toEqual(
      { ok: false, errors: { recentMin: 'range', recentDays: 'range' } },
    );
    expect(read({ on: { ...on, lastOrder: true }, olderThanDays: '30', withinDays: '30' })).toEqual(
      { ok: false, errors: { withinDays: 'not-more' } },
    );
    expect(
      read({ on: { ...on, recentOrders: true }, recentMin: '3', recentDays: '90', ordersMin: 'x' }),
    ).toEqual({ ok: true, rule: LOYAL });
  });

  it('reads a saved rule back unchanged, whatever the order of its lists', () => {
    const rule: GroupRule = {
      v: 1,
      orders: { min: 1, max: null },
      recentOrders: { min: 2, days: 30 },
      lastOrder: { olderThanDays: 5, withinDays: 300 },
      areas: { codes: ['a', 'b'], days: 30 },
      categories: { ids: [CATEGORY], days: 90 },
    };
    expect(readRuleForm(ruleFormOf(rule))).toEqual({ ok: true, rule });
    expect(ruleKey({ ...rule, areas: { codes: ['b', 'a'], days: 30 } })).toBe(ruleKey(rule));
  });
});

describe('a new group by conditions', () => {
  const dialog = (canReadAreas = true, of: CustomerGroup | null = null) => {
    const onSaved = vi.fn();
    render(
      wrap(
        <GroupDialog
          open
          group={of}
          canReadAreas={canReadAreas}
          csrfToken="csrf"
          onClose={vi.fn()}
          onSaved={onSaved}
        />,
      ),
    );
    return onSaved;
  };

  it('shows how many customers match before it is saved, then sends the conditions', async () => {
    const onSaved = dialog();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Loyal' } });
    fireEvent.click(screen.getByRole('radio', { name: /By conditions/ }));
    expect(screen.getByRole('status').textContent).toMatch(/Fill in the conditions/);
    fireEvent.click(screen.getByRole('button', { name: 'Create group' }));
    expect(document.activeElement).toBe(screen.getByText('Turn on at least one condition.'));
    fireEvent.click(screen.getByRole('switch', { name: 'Recent orders' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create group' }));
    // A refused save goes to the first field to correct.
    expect(document.activeElement).toBe(screen.getByLabelText('At least this many orders'));
    fireEvent.change(screen.getByLabelText('Start from'), { target: { value: 'loyal' } });
    // No save while the count is on its way.
    const create = screen.getByRole('button', { name: 'Create group' });
    expect(create.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(create);
    expect(sent('POST', 'customers/admin/groups')).toEqual([]);
    expect(await screen.findByText('41 customers meet these conditions now.')).toBeTruthy();
    expect(sent('POST', 'customers/admin/groups/preview')).toEqual([
      ['POST', 'customers/admin/groups/preview', { rule: LOYAL }, 'csrf'],
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Create group' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent('POST', 'customers/admin/groups')[0]?.[2]).toEqual({
      name: 'Loyal',
      kind: 'rule',
      rule: LOYAL,
    });
  });

  it('counts again after a change, and never shows the count of older conditions', async () => {
    dialog();
    fireEvent.click(screen.getByRole('radio', { name: /By conditions/ }));
    fireEvent.change(screen.getByLabelText('Start from'), { target: { value: 'loyal' } });
    await screen.findByText('41 customers meet these conditions now.');
    preview = () => Promise.resolve(ok({ count: 1 }));
    fireEvent.change(screen.getByLabelText('In the last (days)'), { target: { value: '30' } });
    expect(screen.queryByText(/41 customers/)).toBeNull();
    expect(await screen.findByText('1 customer meets these conditions now.')).toBeTruthy();
    preview = () => Promise.resolve(refused(503, 'access.unavailable'));
    fireEvent.change(screen.getByLabelText('In the last (days)'), { target: { value: '31' } });
    expect(await screen.findByText(/could not be counted/)).toBeTruthy();
    preview = () => Promise.resolve(ok({ count: 2 }));
    fireEvent.click(screen.getByRole('button', { name: 'Count again' }));
    expect(await screen.findByText('2 customers meet these conditions now.')).toBeTruthy();
  });

  it('does not offer areas to an admin who cannot read them', () => {
    dialog(false);
    fireEvent.click(screen.getByRole('radio', { name: /By conditions/ }));
    expect(screen.queryByRole('switch', { name: 'Delivery area' })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Region' })).toBeNull();
    expect(screen.getByRole('switch', { name: 'Bought from a category' })).toBeTruthy();
  });

  it('warns before changing a group a live promotion uses, and sends only what changed', async () => {
    preview = () => Promise.resolve(ok({ count: 5, liveSegmentUse: 'some' }));
    const onSaved = dialog(true, group());
    await screen.findByText('5 customers meet these conditions now.');
    expect(screen.queryByText(/uses this group/)).toBeNull();
    fireEvent.change(screen.getByLabelText('In the last (days)'), { target: { value: '60' } });
    expect(await screen.findByText(/live, waiting or paused uses this group/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent('PUT', `customers/admin/groups/${G}`)[0]?.[2]).toEqual({
      expectedVersion: 3,
      name: 'Loyal',
      description: null,
      rule: { ...NONE, recentOrders: { min: 3, days: 60 } },
    });
  });
});

describe('the members of a group with conditions', () => {
  it('are not changed by hand: no picker offers the group, and its page has no bulk remove', async () => {
    render(
      wrap(
        <>
          <GroupMembersDialog
            action="add"
            count={1}
            groups={[
              { groupId: G, name: 'Loyal', archived: false, kind: 'rule' },
              { groupId: CATEGORY, name: 'Wholesale', archived: false, kind: 'manual' },
            ]}
            fixedGroup={null}
            target={{ ids: [G] }}
            csrfToken="csrf"
            onClose={vi.fn()}
            onDone={vi.fn()}
          />
          <CustomersBulk
            selection={{ ids: [G], allMatching: false, total: 1 }}
            query={DEFAULT_QUERY}
            columns={[]}
            permissionKeys={[VIEW, MANAGE]}
            csrfToken="csrf"
            group={group()}
            onSelectAll={vi.fn()}
            onClear={vi.fn()}
          />
        </>,
      ),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('option', { name: 'Wholesale' })).toBeTruthy();
    expect(within(dialog).queryByRole('option', { name: 'Loyal' })).toBeNull();
    expect(screen.queryByText(/Remove from this group/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Bulk/ })).toBeNull();
  });

  it('shows the conditions on the group page in words', async () => {
    render(
      wrap(
        <GroupPage
          groupId={G}
          accountId="admin-1"
          marketId="NZ"
          zone="Pacific/Auckland"
          paging="pages"
          permissionKeys={[VIEW, MANAGE, SELLERS]}
          csrfToken="csrf"
        />,
      ),
    );
    expect(await screen.findByText('At least 3 orders in the last 90 days')).toBeTruthy();
    expect(
      await screen.findByText('Order delivered in the last 30 days to: Logan and 1 more'),
    ).toBeTruthy();
    expect(await screen.findByText('Bought in the last 180 days from: Bakery')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit…' })).toBeTruthy();
  });
});
