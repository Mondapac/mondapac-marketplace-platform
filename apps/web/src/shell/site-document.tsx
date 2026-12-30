import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages, getTranslations } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import type { CSSProperties, ReactNode } from 'react';
import { effectivePalette, paletteAttribute, rootTokens } from '../preferences/appearance.ts';
import { AppearanceProvider } from '../preferences/appearance-client.tsx';
import { loadLook } from '../preferences/appearance-source.ts';
import {
  PALETTE_COOKIE,
  TEXT_SIZE_COOKIE,
  isPaletteCode,
  textSizeOf,
} from '../preferences/preferences.ts';
import { Ga4 } from '../analytics/ga4.tsx';
import { analyticsIdOf } from '../analytics/ga4-config.ts';
import { nonceOf } from '../security/nonce.ts';
import { loadLinkCounting } from '../campaign-link/link-counting.ts';
import { CONSENT_COOKIE, consentOf } from '../consent/consent.ts';
import { ONE_TAP_HEADER, clientIdOf } from '../one-tap/document-mark.ts';
import { loadOneTapAvailable } from '../one-tap/one-tap-source.ts';
import { fontClassNames } from '../i18n/fonts.ts';
import { readPublishedLocales } from '../i18n/catalogue-source.ts';
import { offeredLanguages, pickerRows } from '../i18n/language-choice.ts';
import { directionOf, htmlLang, languageTag } from '../i18n/locale.ts';
import { PreviewBar } from '../i18n/preview-bar.tsx';
import { readPreview } from '../i18n/preview-source.ts';
import { DELIVER_TO_COOKIE, deliverToOf } from '../delivery/deliver-to.ts';
import { geoGuessConfig, geoGuessOf } from '../delivery/geo-guess.ts';
import { storefrontApiConfig } from '../storefront/config.ts';
import { readSearchCountryWith } from '../delivery/map-key-source.ts';
import { RegisterServiceWorker } from '../pwa/register-service-worker.tsx';
import { THEME_COLOR } from '../pwa/pwa-config.ts';
import { titleTemplate } from '../seo/defaults.ts';
import { loadSiteSeo } from '../seo/seo-settings.ts';
import { headIcons } from '../seo/site-icons.ts';
import { indexingOnFor } from '../seo/indexing.ts';
import { SafeRefresh } from '../errors/safe-refresh.tsx';
import { StoreShell } from './store-shell.tsx';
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
} from '../storefront/source.ts';
import { loadMegaMenu } from '../storefront/mega-menu-source.ts';
import type { CheckoutCustomer } from '../storefront/types.ts';
import { photoBase } from '../storefront/photo-source.ts';
import '../../app/globals.css';
// After globals.css: the store pictures refine the logo tile and the banner it defines.
import '../account/notices.css';
import './mega-menu.css';
import './language-picker.css';
import '../account/food-preferences.css';
import '../reviews/reviews.css';
import '../seller/store-images.css';
import '../blog/blog.css';

export async function siteMetadata(): Promise<Metadata> {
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

export const siteViewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: THEME_COLOR,
};

/**
 * The whole document of a buyer page: `<html>`, the store shell and the scripts every page has.
 *
 * The site has two root layouts, `app/(shop)/layout.tsx` and `app/(checkout)/layout.tsx`, and both
 * draw this, so they look the same. They are two on purpose: Next.js loads a new page whenever the
 * buyer goes from one root layout to the other, by a link, the router or Back and Forward. So no
 * script that a shop page loaded is ever in the document that holds Stripe's card fields (PCI DSS
 * 4.0 6.4.3). Never add an `app/layout.tsx`: with one, both groups are one document again.
 */
export async function SiteDocument({
  customer: customerRead = null,
  oneTapAllowed = false,
  analyticsAllowed = false,
  children,
}: {
  /** The signed-in customer when the server reads it for this page (checkout). */
  readonly customer?: Promise<CheckoutCustomer | null> | null;
  /**
   * Whether Google One Tap may load in this document, when the proxy marked it too. Only the shop's
   * root layout sets it; the checkout, with its card fields, never does.
   */
  readonly oneTapAllowed?: boolean;
  /** Whether Google Analytics may load in this document: the shop's root layout only, as above. */
  readonly analyticsAllowed?: boolean;
  readonly children: ReactNode;
}) {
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
    googleAvailable,
    published,
    customer,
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
    loadOneTapAvailable(),
    readPublishedLocales(),
    customerRead,
  ]);
  const ga4Id = analyticsIdOf(site, incoming.get('host'));
  const deliverTo = deliverToOf(jar.get(DELIVER_TO_COOKIE)?.value);
  // First visit: the edge's approximate area, shown as "Near …" until the buyer confirms one. Only
  // in the country the host's Market searches, so the live lookup can find it.
  const guessConfig = deliverTo ? null : geoGuessConfig();
  const deliverGuess = guessConfig
    ? geoGuessOf(
        guessConfig,
        incoming,
        await readSearchCountryWith(storefrontApiConfig(), incoming),
      )
    : null;
  const consent = consentOf(jar.get(CONSENT_COOKIE)?.value);
  const nonce = nonceOf(incoming.get('content-security-policy'));
  const oneTapClientId = oneTapAllowed ? clientIdOf(incoming.get(ONE_TAP_HEADER)) : null;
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
            <SafeRefresh>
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
                googleAvailable={googleAvailable}
                oneTap={oneTapClientId === null ? null : { clientId: oneTapClientId, nonce }}
                signIn={checkout.customer}
                customer={customer}
                live={storefrontIsLive()}
                assistant={assistant}
                megaMenu={megaMenu}
                languages={languages}
              >
                {children}
              </StoreShell>
            </SafeRefresh>
          </AppearanceProvider>
        </NextIntlClientProvider>
        <RegisterServiceWorker />
        {ga4Id === null || !analyticsAllowed ? null : (
          <Ga4 id={ga4Id} nonce={nonce} enabled={consent?.analytics === true} />
        )}
      </body>
    </html>
  );
}
