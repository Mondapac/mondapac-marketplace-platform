// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { popupOf, type PopupSignUp } from '../src/popup/popup-answer.ts';
import { SignUpFrame } from '../src/popup/sign-up-frame.tsx';
import { SignUpPopup } from '../src/popup/sign-up-popup.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';

// The pictures of the sign-up popup (guest sign-up PR 1.4): checked one by one, shown only where the
// window has room for them, and never in the place of the form or its headline.

const TALL = '01990000-0000-7000-8000-000000000001';
const WIDE = '01990000-0000-7000-8000-000000000002';
const MEDIA = 'https://media.example';
const pathOf = (key: string, size: string) => `/storefront/slide-images/AU/${key}/${size}`;
const picture = (key: string, size: string) => ({
  key,
  url: pathOf(key, size),
  smallUrl: pathOf(key, `${size}-small`),
});
const art = {
  desktop: picture(TALL, 'mobile'),
  phone: picture(WIDE, 'desktop'),
  description: 'Your weekly shop, fresher',
};
const raw = (signUp: object) => ({
  id: '0f8fad5b-d9cb-469f-a165-70867728950e',
  versionNo: 1,
  format: 'modal',
  layout: 'sign-up',
  headline: 'Join Mondapac today',
  body: 'It takes a minute.',
  trigger: 'page-number',
  delaySeconds: 0,
  restDays: 14,
  maxViews: 3,
  signUp: { benefits: ['Keep your cart'], pageNumber: 3, holdoutPercent: 0, ...signUp },
});
const viewOf = (signUp: object, media: string | null = MEDIA) =>
  popupOf(raw(signUp), media) as PopupSignUp;

describe('the pictures of an answer', () => {
  it('are read in both places, every size and format, with their words', () => {
    const { art: read } = viewOf({ look: 'designed', art });
    expect(read).toMatchObject({
      look: 'designed',
      alt: 'Your weekly shop, fresher',
      desktop: { src: `${MEDIA}${pathOf(TALL, 'mobile')}` },
      phone: { src: `${MEDIA}${pathOf(WIDE, 'desktop')}` },
    });
    expect(read?.desktop.set?.srcSet).toContain('mobile-small 400w');
    expect(read?.phone?.set?.srcSet).toContain('desktop-small 960w');
    expect(viewOf({ look: 'picture-text', art: { ...art, description: null } }).art?.alt).toBe('');
    expect(viewOf({ look: 'designed', art: { ...art, phone: undefined } }).art).not.toHaveProperty(
      'phone',
    );
  });

  it.each([
    ['the text look', { look: 'text' }],
    ['an API of before', {}],
    ['a look nobody knows', { look: 'video', art }],
    [
      'a designed picture that says nothing',
      { look: 'designed', art: { ...art, description: null } },
    ],
    ['markup', { look: 'designed', art: { ...art, description: '<b>x</b>' } }],
    [
      'an address of its own',
      { look: 'designed', art: { ...art, desktop: { key: TALL, url: 'https://evil.example/a' } } },
    ],
    ['another size', { look: 'designed', art: { ...art, desktop: picture(TALL, 'desktop') } }],
  ])('leave the form in its text look: %s', (_what, signUp) => {
    const view = viewOf(signUp);
    expect(view).toMatchObject({ signUp: true, headline: 'Join Mondapac today' });
    expect(view).not.toHaveProperty('art');
  });

  it('are none without a media origin', () => {
    expect(viewOf({ look: 'designed', art }, null)).not.toHaveProperty('art');
  });
});

/** The window as `matchMedia` answers it: in CSS pixels, with the default text of the browser. */
let size: { width: number; height: number; text: number };
let listeners: Set<() => void>;
const resize = (next: Partial<typeof size>) => {
  size = { ...size, ...next };
  act(() => listeners.forEach((each) => each()));
};
beforeEach(() => {
  size = { width: 1280, height: 800, text: 16 };
  listeners = new Set();
  window.matchMedia = ((query: string) => ({
    get matches() {
      return [...query.matchAll(/min-(width|height): ([\d.]+)em/gu)].every(
        ([, side, em]) => size[side as 'width' | 'height'] >= Number(em) * size.text,
      );
    },
    addEventListener: (_type: string, call: () => void) => listeners.add(call),
    removeEventListener: (_type: string, call: () => void) => listeners.delete(call),
  })) as never;
});
afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.textSize;
  document.documentElement.style.removeProperty('--sf-text-scale');
});

const nothing = () => undefined;
const frame = (view: PopupSignUp, step: 'email' | 'code' | 'welcome' = 'email') => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider live initialCustomer={null}>
      <SignUpFrame
        view={view}
        step={step}
        email="jo@example.com"
        problem={null}
        resend={{ wait: 0, state: 'idle', ready: false }}
        onClose={nothing}
        onEmail={nothing}
        onCode={nothing}
        onEdit={nothing}
        onChangeEmail={nothing}
        onResend={nothing}
        onUsePassword={nothing}
        onResetPassword={nothing}
        onCreate={nothing}
      />
    </StoreProvider>
  </NextIntlClientProvider>
);
const dialog = () => screen.getByRole('dialog');
const shown = () => dialog().querySelector<HTMLImageElement>('.pu-art img');
const designed = () => viewOf({ look: 'designed', art });

describe('the window', () => {
  it('shows a designed picture beside the form, under a live heading that names the dialog', () => {
    render(frame(designed()));
    expect(shown()?.src).toBe(`${MEDIA}${pathOf(TALL, 'mobile')}`);
    expect(dialog().className).toContain('pu-side');
    const heading = within(dialog()).getByRole('heading', { name: 'Join Mondapac today' });
    expect(dialog().getAttribute('aria-labelledby')).toBe(heading.id);
    // What the picture says is said once: by the picture.
    expect(document.getElementById(dialog().getAttribute('aria-describedby')!)).toBe(shown());
    expect(shown()?.alt).toBe('Your weekly shop, fresher');
    expect(within(dialog()).queryByText('It takes a minute.')).toBeNull();
    expect(within(dialog()).queryByRole('list')).toBeNull();
    expect(dialog().querySelector('.pu-art form, .pu-art button')).toBeNull();
    expect(within(dialog()).getByLabelText('Email')).toBeTruthy();
  });

  it('shows a picture beside its text with all of the text', () => {
    render(frame(viewOf({ look: 'picture-text', art: { ...art, description: null } })));
    expect(shown()?.alt).toBe('');
    expect(within(dialog()).getByText('It takes a minute.')).toBeTruthy();
    expect(within(dialog()).getByText('Keep your cart')).toBeTruthy();
    expect(dialog().getAttribute('aria-describedby')).toBe('pu-body');
  });

  it.each([
    ['a phone', { width: 390, height: 844 }, 'pu-top'],
    ['an upright tablet', { width: 744, height: 1133 }, 'pu-top'],
    ['just wide and high enough', { width: 760, height: 560 }, 'pu-side'],
    ['a short window', { height: 559 }, null],
    ['a phone held sideways', { width: 844, height: 390 }, null],
    ['a small phone', { width: 320, height: 568 }, null],
    ['200% zoom', { width: 640, height: 400 }, null],
    ['a browser with text twice as large', { text: 32 }, null],
  ])('on %s', (_what, window, place) => {
    size = { ...size, ...window };
    render(frame(designed()));
    expect(dialog().className).toBe(`pu-dialog pu-sign${place === null ? '' : ` ${place}`}`);
    const wanted = { 'pu-top': pathOf(WIDE, 'desktop'), 'pu-side': pathOf(TALL, 'mobile') };
    expect(shown()?.getAttribute('src') ?? null).toBe(
      place === null ? null : `${MEDIA}${wanted[place as 'pu-top']}`,
    );
    // The text look stands in with everything the admin wrote.
    expect(within(dialog()).queryByText('Keep your cart') === null).toBe(place !== null);
  });

  it('gives way to the text for "Large" text on a phone, and for a larger text of the site', () => {
    size = { ...size, width: 390, height: 844 };
    document.documentElement.dataset.textSize = 'large';
    render(frame(designed()));
    expect(shown()).toBeNull();
    cleanup();
    delete document.documentElement.dataset.textSize;
    size = { ...size, width: 800, height: 600 };
    document.documentElement.style.setProperty('--sf-text-scale', '1.2');
    render(frame(designed()));
    expect(shown()).toBeNull();
  });

  it('is the text look on a phone without a picture of its own', () => {
    size = { ...size, width: 390, height: 844 };
    render(frame(viewOf({ look: 'designed', art: { ...art, phone: undefined } })));
    expect(shown()).toBeNull();
    expect(within(dialog()).getByText('Keep your cart')).toBeTruthy();
  });

  it('is the text look when the picture does not load, with what was typed still there', () => {
    render(frame(designed()));
    fireEvent.change(within(dialog()).getByLabelText('Email'), { target: { value: 'a@b.au' } });
    fireEvent.error(shown()!);
    expect(shown()).toBeNull();
    expect(dialog().className).not.toContain('pu-side');
    expect(within(dialog()).getByText('It takes a minute.')).toBeTruthy();
    expect(within(dialog()).getByLabelText<HTMLInputElement>('Email').value).toBe('a@b.au');
  });

  it('keeps the field and its keyboard while the window changes, as a phone keyboard does', () => {
    size = { ...size, width: 390, height: 844 };
    render(frame(designed()));
    const field = within(dialog()).getByLabelText('Email');
    field.focus();
    resize({ height: 460 });
    expect(shown()).toBeNull();
    expect(document.activeElement).toBe(field);
    resize({ height: 844 });
    expect(shown()).not.toBeNull();
    expect(document.activeElement).toBe(field);
  });

  it('has no picture on the code and Welcome steps, which start on their own heading', () => {
    const { rerender } = render(frame(designed()));
    for (const step of ['code', 'welcome'] as const) {
      rerender(frame(designed(), step));
      expect(dialog().querySelector('img')).toBeNull();
      expect(dialog().className).toBe('pu-dialog pu-sign');
      expect(document.activeElement).toBe(within(dialog()).getByRole('heading'));
    }
  });

  it('is the text look for somebody who logged in here before: the picture is for new people', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('{"providers":[]}', { status: 200 }))),
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider live initialCustomer={null}>
          <SignUpPopup
            view={designed()}
            known
            resumed={false}
            onProgress={nothing}
            onClose={nothing}
            onSignedIn={nothing}
            onAway={nothing}
          />
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    expect(shown()).toBeNull();
    vi.unstubAllGlobals();
  });
});
