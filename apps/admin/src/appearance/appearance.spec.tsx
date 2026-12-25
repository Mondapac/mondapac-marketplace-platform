// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { AppearancePanel } from './appearance-panel.tsx';
import { appearanceProblemOf } from './errors.ts';
import {
  checksOf,
  contrast,
  lookAnswerOf,
  type LookAnswer,
  type PaletteColors,
} from './look-types.ts';
import { logoAnswerOf, previewUrl, type LogoAnswer } from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const picture = (imageId: string) => ({ imageId, width: 400, height: 80 });
const defaults = (): LogoAnswer => ({
  version: 0,
  main: null,
  mark: null,
  footer: null,
  footerEnabled: false,
  altText: null,
});
const hex = (value: string) => `#${value}`;
const teal: PaletteColors = {
  primary: hex('0e5a57'),
  secondary: hex('237a72'),
  highlight: hex('f2a93b'),
  tint: hex('dceae6'),
  text: hex('14211f'),
  muted: hex('52615e'),
  onAccent: 'text',
};
const builtIn = (code: string, name: string, buyerChoosable = true) => ({
  code,
  name,
  builtIn: true,
  archived: false,
  buyerChoosable,
  colors: teal,
});
const lookBody = (extra: Partial<Record<string, unknown>> = {}, own: unknown[] = []) => ({
  version: 0,
  defaultPalette: 'B',
  buyerChoice: true,
  palettes: [
    builtIn('B', 'Trusted Teal'),
    builtIn('A', 'Shared Table'),
    builtIn('C', 'Midnight Bazaar'),
    builtIn('D', 'Electric Bazaar'),
    ...own,
  ],
  shape: {
    corners: 'soft',
    textSize: 'standard',
    radii: { card: 5, tile: 14, hero: 18 },
    textScale: 1,
  },
  fonts: { enHeading: 'default', enBody: 'default', fa: 'default', ar: 'default' },
  fontChoices: {
    enHeading: ['default', 'figtree', 'inter', 'dm-sans', 'lora'],
    enBody: ['default', 'inter', 'dm-sans', 'source-sans-3'],
    fa: ['default', 'noto-sans-arabic', 'plex-arabic'],
    ar: ['default', 'vazirmatn', 'plex-arabic', 'cairo', 'noto-naskh'],
  },
  ...extra,
});
const look = (extra?: Partial<Record<string, unknown>>, own?: unknown[]): LookAnswer =>
  lookAnswerOf(lookBody(extra, own))!;
const mount = (initial = defaults(), canManage = true, initialLook = look()) =>
  render(
    wrap(
      <AppearancePanel
        initial={initial}
        initialLook={initialLook}
        canManage={canManage}
        csrfToken="csrf"
      />,
    ),
  );
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
const pngFile = (name = 'logo.png', bytes = 10, type = 'image/png') =>
  new File([new Uint8Array(bytes)], name, { type });

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('appearance answers', () => {
  it('reads the settings and refuses another shape', () => {
    expect(
      logoAnswerOf({
        version: 2,
        main: picture('11111111-1111-4111-8111-111111111111'),
        mark: null,
        footer: null,
        footerEnabled: false,
        altText: 'Mondapac',
      }),
    ).toMatchObject({ version: 2, altText: 'Mondapac' });
    expect(logoAnswerOf(null)).toBeNull();
    expect(logoAnswerOf({ version: 'x' })).toBeNull();
  });

  it('builds the admin preview URL per slot size', () => {
    expect(previewUrl('main', 'abc')).toBe('/api/storefront/admin/appearance/logo/images/abc/h80');
    expect(previewUrl('mark', 'abc')).toBe('/api/storefront/admin/appearance/logo/images/abc/m64');
  });

  it('maps API failures to message keys', () => {
    expect(appearanceProblemOf({ status: 409, code: 'storefront.conflict' })).toBe('conflict');
    expect(appearanceProblemOf({ status: 422, code: 'file.bad-shape' })).toBe('file-bad-shape');
    expect(appearanceProblemOf({ status: 0, code: 'network' })).toBe('unavailable');
    expect(
      appearanceProblemOf({
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'pickerLanguages', code: 'value' }] },
      }),
    ).toBe('language-unpublished');
  });
});

describe('AppearancePanel', () => {
  it('shows the Appearance tab, the empty logo slots and no save bar until a change', () => {
    mount();
    expect(screen.getByRole('heading', { name: 'Appearance' })).toBeTruthy();
    expect(screen.getByText('Main logo')).toBeTruthy();
    expect(screen.getByText('Small mark')).toBeTruthy();
    expect(screen.getAllByText('Built-in icon and store name').length).toBe(3);
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('is read-only without the manage permission', () => {
    mount(defaults(), false);
    expect(screen.getByText('You can view these settings but not change them.')).toBeTruthy();
    expect(screen.queryByText('Choose a picture')).toBeNull();
  });

  it('uploads a picture when chosen and saves the slot with the version seen', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    call
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        body: { imageId: id, slot: 'main', width: 400, height: 80 },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: {
          version: 1,
          main: picture(id),
          mark: null,
          footer: null,
          footerEnabled: false,
          altText: 'Mondapac',
        },
      });
    mount();
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [pngFile()] } });
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]).toEqual([
      'POST',
      'storefront/admin/appearance/logo/images',
      { slot: 'main', image: expect.stringMatching(/^[A-Za-z0-9+/=]+$/) as string },
      'csrf',
    ]);
    fireEvent.change(screen.getByLabelText('Logo description'), {
      target: { value: ' Mondapac ' },
    });
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call.mock.calls[1]).toEqual([
      'PUT',
      'storefront/admin/appearance/logo',
      {
        expectedVersion: 0,
        mainImageId: id,
        markImageId: null,
        footerImageId: null,
        footerEnabled: false,
        altText: 'Mondapac',
      },
      'csrf',
    ]);
  });

  it('refuses a wrong type or a too large file before any call', async () => {
    mount();
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [pngFile('a.gif', 10, 'image/gif')] } });
    await screen.findByText('Use a PNG, WebP or JPEG picture.');
    fireEvent.change(input, { target: { files: [pngFile('big.png', 2 * 1024 * 1024 + 1)] } });
    await screen.findByText('That picture is larger than 2 MB.');
    expect(call).not.toHaveBeenCalled();
  });

  it('shows the API refusal of an upload', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 422, code: 'file.bad-shape' },
    });
    mount();
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [pngFile()] } });
    await screen.findByText('That logo is too wide. It can be at most 8 times wider than tall.');
  });

  it('keeps the draft and says so when someone saved first', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'storefront.conflict' },
    });
    call.mockResolvedValueOnce({ ok: false, failure: { status: 503, code: 'network' } });
    mount({ ...defaults(), version: 1, main: picture(id) });
    fireEvent.change(screen.getByLabelText('Logo description'), { target: { value: 'New' } });
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText<HTMLInputElement>('Logo description').value).toBe('New');
  });
});

describe('look answers and readability', () => {
  it('reads the look and refuses another shape', () => {
    expect(look()).toMatchObject({ version: 0, defaultPalette: 'B', corners: 'soft' });
    expect(lookAnswerOf({ version: 1 })).toBeNull();
    expect(lookAnswerOf(lookBody({ palettes: [{ code: 'B' }] }))).toBeNull();
  });

  it('measures contrast like the API gate', () => {
    expect(contrast(hex('ffffff'), hex('000000'))).toBeCloseTo(21, 0);
    expect(checksOf(teal).every((check) => check.ok)).toBe(true);
    const weak = checksOf({ ...teal, primary: hex('f2a93b') }).find((c) => c.role === 'primary')!;
    expect(weak.ok).toBe(false);
  });
});

describe('Colours and Shape cards', () => {
  it('lists the four built-in palettes, locked, with the shop palette chosen', () => {
    mount();
    expect(screen.getByRole('heading', { name: 'Colours' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Shape' })).toBeTruthy();
    expect(
      screen.getByRole('radio', { name: 'Use Trusted Teal as the shop palette' }),
    ).toHaveProperty('checked', true);
    expect(screen.queryByRole('button', { name: 'Edit Trusted Teal' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Duplicate Trusted Teal' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('saves a changed shape and shop palette in one look call with the version seen', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: lookBody({
        version: 1,
        defaultPalette: 'C',
        shape: {
          corners: 'round',
          textSize: 'standard',
          radii: { card: 10, tile: 20, hero: 24 },
          textScale: 1,
        },
      }),
    });
    mount();
    fireEvent.click(screen.getByRole('radio', { name: 'Round' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Use Midnight Bazaar as the shop palette' }));
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]).toEqual([
      'PUT',
      'storefront/admin/appearance/look',
      {
        expectedVersion: 0,
        defaultPalette: 'C',
        buyerChoice: true,
        buyerPalettes: ['B', 'A', 'C', 'D'],
        customPalettes: [],
        corners: 'round',
        textSize: 'standard',
        fonts: { enHeading: 'default', enBody: 'default', fa: 'default', ar: 'default' },
        languagePicker: false,
        pickerLanguages: [],
      },
      'csrf',
    ]);
  });

  it('picks a font per role from the list, saves it with the look and resets to default', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: lookBody({ version: 1 }) });
    mount();
    expect(screen.getByRole('option', { name: 'Plus Jakarta Sans (today)' })).toBeTruthy();
    const heading = screen.getByLabelText('English headings');
    expect(Array.from((heading as HTMLSelectElement).options).map((o) => o.value)).toEqual([
      'default',
      'figtree',
      'inter',
      'dm-sans',
      'lora',
    ]);
    expect(
      Array.from(screen.getByLabelText<HTMLSelectElement>('English body text').options).map(
        (o) => o.value,
      ),
    ).not.toContain('lora');
    const reset = screen.getByRole('button', { name: 'Reset fonts to default' });
    expect(reset).toHaveProperty('disabled', true);
    fireEvent.change(heading, { target: { value: 'lora' } });
    fireEvent.change(screen.getByLabelText('Arabic pages'), { target: { value: 'cairo' } });
    expect(reset).toHaveProperty('disabled', false);
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect((call.mock.calls[0]![2] as { fonts: unknown }).fonts).toEqual({
      enHeading: 'lora',
      enBody: 'default',
      fa: 'default',
      ar: 'cairo',
    });
  });

  it('resets every font to default in the form', () => {
    mount(
      defaults(),
      true,
      look({ fonts: { enHeading: 'inter', enBody: 'dm-sans', fa: 'default', ar: 'cairo' } }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reset fonts to default' }));
    expect(screen.getByLabelText<HTMLSelectElement>('English headings').value).toBe('default');
    expect(screen.getByLabelText<HTMLSelectElement>('Arabic pages').value).toBe('default');
  });

  it('does not save while buyers may choose but no palette is ticked', async () => {
    mount();
    for (const name of ['Trusted Teal', 'Shared Table', 'Midnight Bazaar', 'Electric Bazaar']) {
      fireEvent.click(screen.getByRole('checkbox', { name: `Let buyers choose ${name}` }));
    }
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    expect(await screen.findAllByText(/Tick at least one palette/)).not.toHaveLength(0);
    expect(call).not.toHaveBeenCalled();
  });

  it('turning buyer choice off disables the buyer ticks', () => {
    mount();
    fireEvent.click(screen.getByRole('switch', { name: 'Let buyers change the palette' }));
    expect(screen.getByRole('checkbox', { name: 'Let buyers choose Shared Table' })).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('makes a palette from a copy, refusing a weak colour until it is readable', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate Trusted Teal' }));
    const dialog = await screen.findByRole('dialog');
    const primary = within(dialog).getByLabelText('Primary');
    fireEvent.change(primary, { target: { value: hex('f2a93b') } });
    expect(within(dialog).getByTestId('ratio-primary').textContent).toMatch(/Too weak/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use palette' }));
    expect(within(dialog).getByText(/White text on Primary is/)).toBeTruthy();
    fireEvent.change(primary, { target: { value: hex('0e5a57') } });
    expect(within(dialog).getByTestId('ratio-primary').textContent).toMatch(/Readable/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use palette' }));
    await waitFor(() => expect(screen.getByText('Copy of Trusted Teal')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy();
    call.mockResolvedValueOnce({ ok: true, status: 200, body: lookBody({ version: 1 }) });
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]![2]).toMatchObject({
      customPalettes: [{ code: 'P1', name: 'Copy of Trusted Teal', archived: false }],
    });
  });

  it('archives a saved palette of its own and keeps the shop palette from being archived', () => {
    const own = {
      code: 'P1',
      name: 'Ramadan Gold',
      builtIn: false,
      archived: false,
      buyerChoosable: true,
      colors: teal,
    };
    mount(defaults(), true, look({ version: 1 }, [own]));
    fireEvent.click(screen.getByRole('button', { name: 'Archive Ramadan Gold' }));
    expect(screen.getByRole('button', { name: 'Restore Ramadan Gold' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Let buyers choose Ramadan Gold' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(
      screen.getByRole('radio', { name: 'Use Ramadan Gold as the shop palette' }),
    ).toHaveProperty('disabled', true);
  });

  it('keeps the draft when someone saved the look first', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'storefront.conflict' },
    });
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: lookBody({ version: 3, defaultPalette: 'A' }),
    });
    mount();
    fireEvent.click(screen.getByRole('radio', { name: 'Sharp' }));
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('radio', { name: 'Sharp' }).getAttribute('aria-checked')).toBe('true');
  });

  it('is read-only without the manage permission', () => {
    mount(defaults(), false);
    expect(screen.queryByRole('button', { name: 'New palette' })).toBeNull();
    expect(
      screen.getByRole('radio', { name: 'Use Shared Table as the shop palette' }),
    ).toHaveProperty('disabled', true);
  });
});

describe('Store header card', () => {
  const header = (extra: Partial<Record<string, unknown>> = {}) =>
    look({
      languagePicker: true,
      pickerLanguages: ['fa'],
      siteLanguages: ['en', 'fa', 'ar'],
      ...extra,
    });
  const box = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name });

  it('is off by default, with the list locked', () => {
    mount(defaults(), true, look({ siteLanguages: ['en', 'fa'] }));
    expect(screen.getByRole('switch', { name: 'Language picker' })).toHaveProperty(
      'ariaChecked',
      'false',
    );
    expect(box('Persian · فارسی').disabled).toBe(true);
    expect(screen.getByText('Turn on the picker to choose languages.')).toBeTruthy();
  });

  it('keeps English ticked and lists the published languages, a new one unticked', () => {
    mount(defaults(), true, header());
    expect(box('English')).toMatchObject({ checked: true, disabled: true });
    expect(box('Persian · فارسی')).toMatchObject({ checked: true, disabled: false });
    expect(box('Arabic · العربية')).toMatchObject({ checked: false, disabled: false });
    expect(screen.queryByRole('checkbox', { name: /Korean/u })).toBeNull();
    expect(screen.getByText(/Not published yet: .*Korean/u)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Languages' }).getAttribute('href')).toBe(
      '/settings/languages',
    );
  });

  it('says that the picker stays hidden while only English is ticked', () => {
    mount(defaults(), true, header());
    fireEvent.click(box('Persian · فارسی'));
    expect(
      screen.getByText('Tick at least one more language. The picker stays hidden until then.'),
    ).toBeTruthy();
    cleanup();
    mount(defaults(), true, header({ pickerLanguages: [], siteLanguages: ['en'] }));
    expect(screen.getByText(/No other language is published yet/u)).toBeTruthy();
  });

  it('keeps the tick of a language that was turned off, and saves both fields', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: lookBody({
        version: 1,
        languagePicker: true,
        pickerLanguages: ['ar', 'ko'],
        siteLanguages: ['en', 'ar'],
      }),
    });
    mount(
      defaults(),
      true,
      header({ languagePicker: false, pickerLanguages: ['ko'], siteLanguages: ['en', 'ar'] }),
    );
    expect(screen.getByText(/Ticked, but not published now: Korean/u)).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'Language picker' }));
    fireEvent.click(box('Arabic · العربية'));
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]![2]).toMatchObject({
      languagePicker: true,
      pickerLanguages: ['ko', 'ar'],
    });
  });

  it('ticking and unticking the same language is no change', () => {
    mount(defaults(), true, header({ pickerLanguages: ['ar', 'fa'] }));
    fireEvent.click(box('Arabic · العربية'));
    fireEvent.click(box('Arabic · العربية'));
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('says so when the published languages cannot be read, and still shows the saved ticks', () => {
    mount(defaults(), true, header({ siteLanguages: null }));
    expect(screen.getByText(/can't be read right now/u)).toBeTruthy();
    expect(box('Persian · فارسی').checked).toBe(true);
  });

  it('is read-only without the permission to manage', () => {
    mount(defaults(), false, header());
    expect(screen.getByRole('switch', { name: 'Language picker' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(box('Persian · فارسی').disabled).toBe(true);
  });
});
