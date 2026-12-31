// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { sellerOrdersHref, storeUrlOf } from './header-links.ts';
import { SellerHeader } from './seller-header.tsx';
import { expectToast } from '../../test/toast-spy.ts';

const call = vi.mocked(callApi);
const SELLER = '0190a000-0000-7000-8000-0000000000a1';

type Props = Partial<React.ComponentProps<typeof SellerHeader>>;
const mount = (over: Props = {}) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SellerHeader
        sellerId={SELLER}
        storeName="Cedar Lane Halal Meats"
        accessLabel="Approved"
        accessTone="success"
        access="approved"
        storeUrl="https://shop.example.test/s/cedar-lane"
        canSeeOrders
        canOpenPanel
        canSuspend
        canAllowReapply={false}
        canResetOwner
        canRecalculate
        csrfToken="csrf"
        {...over}
      />
    </NextIntlClientProvider>,
  );
const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'More actions' }));

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('SellerHeader', () => {
  it('shows the breadcrumb, the one title with its badge and the buttons, and no subtitle', () => {
    mount();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Cedar Lane Halal Meats');
    expect(screen.getByText('Approved')).toBeTruthy();
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(crumbs.querySelector('a')?.getAttribute('href')).toBe('/sellers');
    const store = screen.getByRole('link', { name: 'View store' });
    expect(store.getAttribute('href')).toBe('https://shop.example.test/s/cedar-lane');
    expect(store.getAttribute('rel')).toBe('noopener');
    expect(screen.getByRole('link', { name: 'Orders' }).getAttribute('href')).toBe(
      `/orders?sellerId=${SELLER}`,
    );
    expect(screen.getByRole('button', { name: 'Suspend…' })).toBeTruthy();
  });

  it('offers Lift suspension, not Suspend, for a suspended seller', () => {
    mount({ access: 'suspended', accessLabel: 'Suspended', accessTone: 'critical' });
    expect(screen.getByRole('button', { name: 'Lift suspension' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Suspend…' })).toBeNull();
  });

  it.each(['pending', 'rejected', 'suspended'])('shows no View store for a %s seller', (access) => {
    mount({ access });
    expect(screen.queryByRole('link', { name: 'View store' })).toBeNull();
  });

  it('offers one more application only for a rejected seller with none left', () => {
    const button = () => screen.queryByRole('button', { name: 'Allow one more application' });
    mount({ access: 'rejected', canAllowReapply: true });
    expect(button()).toBeTruthy();
    cleanup();
    mount({ access: 'rejected' });
    expect(button()).toBeNull();
    cleanup();
    mount({ access: 'pending', canAllowReapply: true });
    expect(button()).toBeNull();
  });

  it('links to the Audit log of the seller, only for a role that may open it', () => {
    mount();
    openMenu();
    expect(screen.queryByRole('menuitem', { name: 'Audit log' })).toBeNull();
    cleanup();
    mount({ auditLog: true });
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Audit log' }));
    expect(router.push).toHaveBeenCalledWith(`/security/activity?when=all&seller=${SELLER}`);
  });

  it('leaves out what the role or the state does not allow', () => {
    mount({ storeUrl: null, canSeeOrders: false, canSuspend: false, access: 'pending' });
    expect(screen.queryByRole('link', { name: 'View store' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Orders' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Suspend…' })).toBeNull();
    openMenu();
    expect(screen.getByRole('menuitem', { name: 'Copy seller ID' })).toBeTruthy();
  });

  it('keeps only the menu items the role may use', () => {
    mount({ canResetOwner: false, canRecalculate: false });
    openMenu();
    expect(screen.queryByRole('menuitem', { name: /Reset owner/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Recalculate health' })).toBeNull();
  });

  it('queues a health recount from the menu and says so in a toast', async () => {
    call.mockResolvedValue({ ok: true, status: 202, body: { status: 'queued' } });
    mount();
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Recalculate health' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `sellers/admin/${SELLER}/health/recalculate`,
        {},
        'csrf',
      ),
    );
    await expectToast(/within about two minutes/);
  });

  it('says when the recount could not be queued', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'sellers.unavailable' } });
    mount();
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Recalculate health' }));
    await expectToast(/could not be queued/, 'error');
  });

  it('opens the owner two-step reset dialog from the menu', () => {
    mount();
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reset owner two-step…' }));
    expect(screen.getByText('Start a two-step reset?')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('copies the seller id', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    mount();
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy seller ID' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(SELLER));
    await expectToast('Seller ID copied.');
    vi.unstubAllGlobals();
  });
});

describe('header links', () => {
  it('builds the store and orders addresses', () => {
    expect(storeUrlOf('https://shop.example.test', 'cedar')).toBe(
      'https://shop.example.test/s/cedar',
    );
    expect(storeUrlOf(null, 'cedar')).toBeNull();
    expect(storeUrlOf('https://shop.example.test', null)).toBeNull();
    expect(sellerOrdersHref(SELLER)).toBe(`/orders?sellerId=${SELLER}`);
  });

  it('opens the panel of an approved seller only, for a holder of the permission', () => {
    const button = () => screen.queryByRole('button', { name: 'Open seller panel' });
    mount();
    expect(button()).toBeTruthy();
    cleanup();
    mount({ access: 'suspended' });
    expect(button()).toBeNull();
    cleanup();
    mount({ canOpenPanel: false });
    expect(button()).toBeNull();
  });
});
