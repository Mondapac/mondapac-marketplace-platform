import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages, getTranslations } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import type { CSSProperties, ReactNode } from 'react';
import { effectivePalette, paletteAttribute, rootTokens } from '../src/preferences/appearance.ts';
import { AppearanceProvider } from '../src/preferences/appearance-client.tsx';
import { loadLook } from '../src/preferences/appearance-source.ts';
import {
  PALETTE_COOKIE,
  TEXT_SIZE_COOKIE,
  isPaletteCode,
  textSizeOf,
} from '../src/preferences/preferences.ts';
import { Ga4 } from '../src/analytics/ga4.tsx';
import { analyticsIdOf } from '../src/analytics/ga4-config.ts';
import { nonceOf } from '../src/security/nonce.ts';
import { loadLinkCounting } from '../src/campaign-link/link-counting.ts';
import { CONSENT_COOKIE, consentOf } from '../src/consent/consent.ts';
import { fontClassNames } from '../src/i18n/fonts.ts';
import { readPublishedLocales } from '../src/i18n/catalogue-source.ts';
import { offeredLanguages, pickerRows } from '../src/i18n/language-choice.ts';
import { directionOf, htmlLang, languageTag } from '../src/i18n/locale.ts';
import { PreviewBar } from '../src/i18n/preview-bar.tsx';
import { readPreview } from '../src/i18n/preview-source.ts';
import { DELIVER_TO_COOKIE, deliverToOf } from '../src/delivery/deliver-to.ts';
import { geoGuessConfig, geoGuessOf } from '../src/delivery/geo-guess.ts';
import { countryFor, placesDeps } from '../src/delivery/places-server.ts';
import { RegisterServiceWorker } from '../src/pwa/register-service-worker.tsx';
import { THEME_COLOR } from '../src/pwa/pwa-config.ts';
import { titleTemplate } from '../src/seo/defaults.ts';
import { loadSiteSeo } from '../src/seo/seo-settings.ts';
import { headIcons } from '../src/seo/site-icons.ts';
import { indexingOnFor } from '../src/seo/indexing.ts';
import { StoreShell } from '../src/shell/store-shell.tsx';
import {
  loadAssistant,
  loadCartSource,
  loadLiveCart,
  loadDepartments,
  loadTileBackground,
  loadCheckout,
  loadDeliveryLocator,
  loadStorefrontContent,
  storefrontIsLive,
} from '../src/storefront/source.ts';
import { loadMegaMenu } from '../src/storefront/mega-menu-source.ts';
import { photoBase } from '../src/storefront/photo-source.ts';
import './globals.css';
// After globals.css: the store pictures refine the logo tile and the banner it defines.
import '../src/account/notices.css';
import '../src/shell/mega-menu.css';
import '../src/shell/language-picker.css';
import '../src/account/food-preferences.css';
import '../src/reviews/reviews.css';
import '../src/seller/store-images.css';
import '../src/blog/blog.css';

export async function generateMetadata(): Promise<Metadata> {
  const [t, site] = await Promise.all([getTranslations('store'), loadSiteSeo()]);
  const name = site.siteName ?? t('title');
  return {
    // A page that sets a plain title gets the store suffix; the pages' own helper sets it whole.
    title: { default: name, template: titleTemplate(name, site.titleTemplate ?? undefined) },
    description: site.defaultDescription ?? t('description'),
    // iOS home-screen install (the manifest covers the other browsers).
    appleWebApp: { capable: true, title: name, statusBarStyle: 'default' },
    // Next emits only the unprefixed mobile-web-app-capable; older iOS reads the apple- one.
    other: { 'apple-mobile-web-app-capable': 'yes' },
    icons: headIcons(site),
    ...(indexingOnFor(site) ? {} : { robots: { index: false, follow: false } }),
  };
}

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: THEME_COLOR,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [
    messages,
    locale,
    jar,
    content,
    cartSource,
    liveCart,
    photos,
    checkout,
    assistant,
    locator,
    incoming,
    departments,
    preview,
    tileBackground,
    look,
    site,
    megaMenu,
    campaignsAvailable,
    published,
  ] = await Promise.all([
    getMessages(),
    getLocale(),
    cookies(),
    loadStorefrontContent(),
    loadCartSource(),
    loadLiveCart(),
    photoBase(),
    loadCheckout(),
    loadAssistant(),
    loadDeliveryLocator(),
    headers(),
    loadDepartments(),
    readPreview(),
    loadTileBackground(),
    loadLook(),
    loadSiteSeo(),
    loadMegaMenu(),
    loadLinkCounting(),
    readPublishedLocales(),
  ]);
  const ga4Id = analyticsIdOf(site, incoming.get('host'));
  const deliverTo = deliverToOf(jar.get(DELIVER_TO_COOKIE)?.value);
  // First visit: the edge's approximate area, shown as "Near …" until the buyer confirms one. Only
  // in the country the host's Market searches, so the live lookup can find it.
  const guessConfig = deliverTo ? null : geoGuessConfig();
  const deliverGuess = guessConfig
    ? geoGuessOf(guessConfig, incoming, countryFor(placesDeps(), incoming))
    : null;
  const consent = consentOf(jar.get(CONSENT_COOKIE)?.value);
  const lang = languageTag(locale);
  // A staff preview fixes the language of its pages, so it has no picker.
  const languages =
    preview === null ? pickerRows(offeredLanguages(look.headerLanguages, published), lang) : [];
  // The palette: the buyer's kept choice while the admin still offers it, else the admin's default.
  const kept = jar.get(PALETTE_COOKIE)?.value;
  const palette = effectivePalette(look, isPaletteCode(kept) ? kept : null);
  const tokens = {
    ...rootTokens(look, palette),
    ...(tileBackground === null ? {} : { '--sf-tile-bg': tileBackground }),
  };
  const textSize = textSizeOf(jar.get(TEXT_SIZE_COOKIE)?.value);
  return (
    <html
      lang={htmlLang(lang)}
      dir={directionOf(lang)}
      className={fontClassNames(lang, look.fonts)}
      data-palette={paletteAttribute(palette)}
      data-text-size={textSize === 'auto' ? undefined : textSize}
      // The Market's studio background behind product photos (photo studio 3j); absent keeps the tile's own colour.
      data-tile-bg={tileBackground === null ? undefined : ''}
      // The header starts taller where the mega menu bar is drawn (mega-menu.css), so the side menu
      // does not jump when the header is measured.
      data-mega-bar={megaMenu.menu === null ? undefined : ''}
      style={Object.keys(tokens).length === 0 ? undefined : (tokens as CSSProperties)}
      suppressHydrationWarning
    >
      <body>
        <NextIntlClientProvider messages={messages}>
          <AppearanceProvider look={look}>
            {preview === null ? null : <PreviewBar preview={preview} />}
            <StoreShell
              content={content}
              cartSource={cartSource}
              liveCart={liveCart}
              photoBase={photos}
              departments={departments}
              locator={locator}
              deliverTo={deliverTo}
              deliverGuess={deliverGuess}
              consent={consent}
              analyticsAvailable={ga4Id !== null}
              campaignsAvailable={campaignsAvailable}
              signIn={checkout.customer}
              live={storefrontIsLive()}
              assistant={assistant}
              megaMenu={megaMenu}
              languages={languages}
            >
              {children}
            </StoreShell>
          </AppearanceProvider>
        </NextIntlClientProvider>
        <RegisterServiceWorker />
        {ga4Id === null ? null : (
          <Ga4
            id={ga4Id}
            nonce={nonceOf(incoming.get('content-security-policy'))}
            enabled={consent?.analytics === true}
          />
        )}
      </body>
    </html>
  );
}
