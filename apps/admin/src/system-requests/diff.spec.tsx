// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { ChangeDiff, RequestedAction } from './diff.tsx';

type Values = Readonly<Record<string, unknown>>;
function show(before: Values | null, after: Values | null) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <RequestedAction kind="catalog.brand" before={before} after={after} history={false} />
    </NextIntlClientProvider>,
  );
}
const HIDDEN = 'The details of this request are visible to admins who may review it.';
afterEach(cleanup);

describe('RequestedAction', () => {
  it('says who may see the details when the API sent no after, and shows nothing else', () => {
    show(null, null);
    expect(screen.getByText(HIDDEN)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'What the subject holds now' })).toBeNull();
  });

  it('leaves out the current values, without a hidden note, when only before is missing', () => {
    show(null, { action: 'delete' });
    expect(screen.getByText('Delete')).toBeTruthy();
    expect(screen.queryByText(HIDDEN)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'What the subject holds now' })).toBeNull();
  });

  it('names the import action and lists its details', () => {
    show({ rows: 0 }, { action: 'import', rows: 120 });
    expect(screen.getByText('Import')).toBeTruthy();
    expect(screen.getByText('120')).toBeTruthy();
  });

  it('names an unknown action by its own words, as inert text', () => {
    show({ name: 'Acme' }, { action: 'rebuild-index<b>' });
    expect(screen.getByText('Rebuild index<b>')).toBeTruthy();
    expect(screen.getByText('Acme')).toBeTruthy();
  });

  it('says so when the action itself is not named', () => {
    show({ name: 'Acme' }, { name: 'x' });
    expect(screen.getByText('Action not named')).toBeTruthy();
  });

  it('shows the target of a merge in the title', () => {
    show({ name: 'Acme' }, { action: 'merge', intoId: 'b-2', intoName: 'Acme Pty' });
    expect(screen.getByText('Merge into Acme Pty')).toBeTruthy();
    expect(screen.getByText('b-2')).toBeTruthy();
  });
});

describe('role names in people requests', () => {
  const catalogue = {
    items: [
      { roleId: 'r-fin', kind: 'system', seedCode: 'finance', name: null },
      { roleId: 'r-cat', kind: 'default', seedCode: 'catalogue-moderator', name: null },
      { roleId: 'r-own', kind: 'custom', seedCode: null, name: ' Night shift ' },
    ],
    keys: [],
  };
  afterEach(() => vi.unstubAllGlobals());

  function answer(body: unknown, status = 200) {
    const fetcher = vi.fn<(url: string) => Promise<Response>>(() =>
      Promise.resolve(new Response(JSON.stringify(body), { status })),
    );
    vi.stubGlobal('fetch', fetcher);
    return fetcher;
  }

  it("names the old and new role of an admin's role change, under a Role title", async () => {
    const fetcher = answer(catalogue);
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <ChangeDiff
          kind="identity.admin-roles"
          before={{ roleIds: ['r-fin'] }}
          after={{ roleIds: ['r-own'] }}
          history={false}
        />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText('Finance')).toBeTruthy();
    expect(screen.getByText('Night shift')).toBeTruthy();
    expect(screen.getByText('Role')).toBeTruthy();
    expect(screen.queryByText('Role ids')).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0]?.[0])).toBe('/api/identity/admin/roles');
  });

  it('keeps the ids when the viewer may not read the roles', async () => {
    const fetcher = answer({ code: 'access.denied' }, 403);
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <ChangeDiff
          kind="identity.admin-roles"
          before={{ roleIds: ['r-fin'] }}
          after={{ roleIds: ['r-gone'] }}
          history={false}
        />
      </NextIntlClientProvider>,
    );
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    expect(screen.getByText('r-fin')).toBeTruthy();
    expect(screen.getByText('r-gone')).toBeTruthy();
  });

  it('names the role of a sensitive invitation waiting for approval', async () => {
    answer(catalogue);
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <RequestedAction
          kind="identity.admin-invitation-sensitive"
          before={{ roleId: 'r-cat', roleVersion: 3 }}
          after={{ action: 'invite', roleId: 'r-cat' }}
          history={false}
        />
      </NextIntlClientProvider>,
    );
    expect(await screen.findAllByText('Catalogue moderator')).toHaveLength(2);
  });

  it('reads no roles for a request of another kind', () => {
    const fetcher = answer(catalogue);
    show({ name: 'Acme' }, { action: 'delete' });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('one payout term of a seller', () => {
  const shown = (before: Values, after: Values) => {
    const { container } = render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <ChangeDiff
          kind="commission-payouts.payout-terms"
          before={before}
          after={after}
          history={false}
        />
      </NextIntlClientProvider>,
    );
    return (container.textContent ?? '').replace(/[\u2066-\u2069\u200e]/g, '');
  };

  it('says the setting, the values and the start in words', () => {
    const term = { setting: 'payout-minimum', currency: 'AUD' };
    const text = shown(
      { ...term, number: null },
      { ...term, number: 9000, startsAt: '2027-03-01T00:00:00Z', id: 'v1' },
    );
    expect(text).toContain('Smallest payout');
    expect(text).toContain('The general value');
    expect(text).toContain('$90.00');
    expect(text).toMatch(/Starts.*2027/);
    expect(text).not.toMatch(/9000|v1|Number/);
  });

  it('shows a request from before the dated terms as it was stored', () => {
    const text = shown({ holdDaysCarrier: 7 }, { holdDaysCarrier: 14 });
    expect(text).toContain('Hold days carrier');
  });
});

describe('the commission rate of a seller', () => {
  const shown = (before: Values, after: Values) => {
    const { container } = render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <ChangeDiff
          kind="commission-payouts.commission-rate"
          before={before}
          after={after}
          history={false}
        />
      </NextIntlClientProvider>,
    );
    return (container.textContent ?? '').replace(/[\u2066-\u2069\u200e]/g, '');
  };

  it('says the rates and the start, and not the id of the change', () => {
    const text = shown(
      { rateBps: null },
      { rateBps: 1250, startsAt: '2027-03-01T00:00:00Z', id: 'v1' },
    );
    expect(text).toContain('12.5%');
    expect(text).toMatch(/Starts.*2027/);
    expect(text).not.toMatch(/1250|v1/);
  });

  it('shows a request from before the dated rates', () => {
    expect(shown({ rateBps: 1500 }, { rateBps: 1200 })).toMatch(/12%.*15%|15%.*12%/);
  });
});
