import { THEME_COOKIE, themeChoice } from '@mondapac/ui';
import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import type { ReactNode } from 'react';
import { textsOf } from '../src/i18n/route-texts.tsx';
import './globals.css';

export const metadata: Metadata = {
  title: 'Mondapac Seller',
  // Safari reads the icon and the name under it from here, not from the manifest.
  icons: { apple: '/icons/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'Seller panel' },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading the request headers makes every page dynamic, so the proxy's nonce reaches Next's
  // own scripts (ADR-0034 decision 6).
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  // Only what the error page needs; each part of the panel adds its own texts in its layout.
  const messages = await textsOf('');
  const locale = await getLocale();
  // A saved theme is set here; "system" is resolved by the head script before the first paint,
  // which changes the attribute React rendered, hence suppressHydrationWarning.
  const choice = themeChoice((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html
      lang={locale}
      dir="ltr"
      data-theme-choice={choice}
      data-theme={choice === 'system' ? undefined : choice}
      suppressHydrationWarning
    >
      <head>
        {/* Blocking on purpose: it must set the theme before the first paint. */}
        <script nonce={nonce} src="/theme.js" />
      </head>
      <body>
        <NextIntlClientProvider messages={messages}>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
