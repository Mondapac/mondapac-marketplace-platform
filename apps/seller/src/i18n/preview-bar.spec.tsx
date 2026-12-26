import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import english from '../../messages/en.json';

const shown = vi.hoisted(() => ({ preview: true }));
vi.mock('../../app/globals.css', () => ({}));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers()),
  cookies: () => Promise.resolve({ get: () => undefined }),
}));
// The real provider reads the request of a running Next.js.
vi.mock('next-intl', () => ({
  NextIntlClientProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('./route-texts.tsx', () => ({ textsOf: () => Promise.resolve({}) }));
vi.mock('./panel-language.ts', () => ({
  readPanelLanguage: () =>
    Promise.resolve({
      language: 'fa',
      locale: 'fa-AU',
      // A draft that would hide what the bar says.
      messages: { panel: { preview: { title: 'x', note: 'Live panel', exit: 'Continue' } } },
      preview: shown.preview,
    }),
}));

const { default: RootLayout } = await import('../../app/layout.tsx');
const page = async () => renderToStaticMarkup(await RootLayout({ children: 'page' }));

it("says in the panel's own English that this is a preview, whatever the draft says", async () => {
  const html = await page();
  expect(html).toContain('<html lang="fa-AU" dir="rtl"');
  for (const text of Object.values(english.panel.preview)) expect(html).toContain(text);
  expect(html).not.toContain('Live panel');
  expect(html).not.toContain('Continue');
});

it('has no bar without a preview', async () => {
  shown.preview = false;
  expect(await page()).not.toContain(english.panel.preview.title);
});
