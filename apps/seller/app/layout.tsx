import { LanguagePreviewBar, THEME_COOKIE, themeChoice } from '@mondapac/ui';
import { directionOf } from '@mondapac/ui/format';
import { PREVIEW_EXIT_PATH } from '@mondapac/panel-server/language-preview';
import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import type { ReactNode } from 'react';
import english from '../messages/en.json';
import { readPanelLanguage } from '../src/i18n/panel-language.ts';
import { manifestPath } from '../src/i18n/web-manifest.ts';
import { textsOf } from '../src/i18n/route-texts.tsx';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const [t, { language }] = await Promise.all([getTranslations('panel.app'), readPanelLanguage()]);
  return {
    title: t('title'),
    manifest: manifestPath(language),
    // Safari reads the icon and the name under it from here, not from the manifest.
    icons: { apple: '/icons/apple-touch-icon.png' },
    appleWebApp: { capable: true, title: t('short') },
  };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading the request headers makes every page dynamic, so the proxy's nonce reaches Next's
  // own scripts (ADR-0034 decision 6).
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  // Only what the error page needs; each part of the panel adds its own texts in its layout.
  const messages = await textsOf('');
  const { locale, language, preview } = await readPanelLanguage();
  // A saved theme is set here; "system" is resolved by the head script before the first paint,
  // which changes the attribute React rendered, hence suppressHydrationWarning.
  const choice = themeChoice((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <html
      lang={locale}
      dir={directionOf(locale)}
      data-theme-choice={choice}
      data-theme={choice === 'system' ? undefined : choice}
      suppressHydrationWarning
    >
      <head>
        {/* Blocking on purpose: it must set the theme before the first paint. */}
        <script nonce={nonce} src="/theme.js" />
      </head>
      <body>
        {preview ? (
          <LanguagePreviewBar
            language={language}
            // Always the panel's own English: a draft text must not be able to say what this bar says.
            labels={english.panel.preview}
            exitAction={PREVIEW_EXIT_PATH}
          />
        ) : null}
        <NextIntlClientProvider messages={messages}>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
