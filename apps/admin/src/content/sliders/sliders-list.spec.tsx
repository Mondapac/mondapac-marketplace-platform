// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { expectToast } from '../../../test/toast-spy.ts';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import type { SliderGates, SliderList } from './slider-types.ts';
import { SlidersList } from './sliders-list.tsx';
import { LIST, uuid, viewOf } from '../../../test/sliders-data.ts';

const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body }) as never;
const ALL: SliderGates = {
  canEdit: true,
  canPause: true,
  canPublish: true,
  canPickStores: true,
  canPickBrands: true,
  canPickPromotions: true,
};

function mount(list: SliderList = LIST, gates: Partial<SliderGates> = {}) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SlidersList
        list={list}
        gates={{ ...ALL, ...gates }}
        csrfToken="c1"
        zone="Australia/Brisbane"
      />
    </NextIntlClientProvider>,
  );
}
const dialog = () => within(screen.getByRole('dialog'));
const menuOf = (slider: string) =>
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${slider}` }));
const act = (slider: string, item: string) => {
  menuOf(slider);
  fireEvent.click(screen.getByRole('menuitem', { name: item }));
};
const items = () => screen.getAllByRole('menuitem').map((item) => item.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockResolvedValue(ok(viewOf({ id: uuid(9) })));
});
afterEach(cleanup);

describe('the sliders list', () => {
  it('shows each slider with its live slides, state and last change', () => {
    mount();
    const [, home, , dairy, ramadan] = screen.getAllByRole('row');
    expect(within(home!).getByRole('link', { name: 'Home top' }).getAttribute('href')).toBe(
      `/content/sliders/${uuid(700)}`,
    );
    expect(within(home!).getByText('1 of 4 live')).toBeTruthy();
    expect(within(home!).getByText('Unpublished changes')).toBeTruthy();
    expect(within(home!).getByText(/23 Dec.*, John$/)).toBeTruthy();
    expect(within(dairy!).getByText('Waiting for approval')).toBeTruthy();
    expect(within(ramadan!).getByText('Paused')).toBeTruthy();
  });

  it('makes a slider and opens it, once however often the button is pressed', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Create slider' }));
    const confirm = dialog().getByRole('button', { name: 'Create slider' });
    fireEvent.click(confirm);
    expect(dialog().getByText('This field is required.')).toBeTruthy();
    fireEvent.change(dialog().getByLabelText('Name'), { target: { value: ' Eid ' } });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/content/sliders/${uuid(9)}`));
    expect(call.mock.calls).toEqual([
      ['POST', 'storefront/admin/sliders', { name: 'Eid', start: { kind: 'empty' } }, 'c1'],
    ]);
  });

  it('copies a slider under a name that fits', async () => {
    const [first] = LIST.items;
    mount({ ...LIST, items: [{ ...first!, name: 'x'.repeat(80) }] });
    act('x'.repeat(80), 'Make a copy…');
    fireEvent.click(dialog().getByRole('button', { name: 'Make a copy' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(call.mock.calls[0]![2]).toEqual({
      name: `Copy of ${'x'.repeat(72)}`,
      start: { kind: 'copy', sliderId: uuid(700) },
    });
  });

  it('pauses a slider on the site and only then lets it be archived', async () => {
    mount();
    menuOf('Home top');
    expect(screen.getByRole('menuitem', { name: /Archive/ }).getAttribute('aria-disabled')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pause…' }));
    fireEvent.click(dialog().getByRole('button', { name: 'Pause slider' }));
    await expectToast('Slider paused.');
    act('Ramadan 2026', 'Archive…');
    fireEvent.click(dialog().getByRole('button', { name: 'Archive slider' }));
    await expectToast('Slider archived.');
    expect(call.mock.calls.map(([, path, body]) => [path, body])).toEqual([
      [`storefront/admin/sliders/${uuid(700)}/pause`, {}],
      [`storefront/admin/sliders/${uuid(703)}/archive`, { expectedVersion: 4 }],
    ]);
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it('offers each action only with its own key', () => {
    mount(LIST, { canEdit: false, canPublish: false });
    expect(screen.queryByRole('button', { name: 'Create slider' })).toBeNull();
    menuOf('Home top');
    expect(items()).toEqual(['View', 'Pause…']);
    cleanup();
    mount(LIST, { canPause: false, canPublish: false });
    menuOf('Ramadan 2026');
    expect(items()).toEqual(['Edit', 'Make a copy…', 'Rename…', 'Archive…']);
  });

  it('says why no other slider can be added', () => {
    mount({ ...LIST, limits: { sliders: 4 } });
    expect(screen.getByText(/You have 4 sliders, the most allowed/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create slider' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
