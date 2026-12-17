import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { Header } from '../../src/shell/header.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../../src/storefront/sample-cart.ts';
import {
  effectivePalette,
  lookOf,
  paletteAttribute,
  rootTokens,
} from '../../src/preferences/appearance.ts';
import { AppearanceProvider } from '../../src/preferences/appearance-client.tsx';
import { PalettePicker } from '../../src/preferences/palette-picker.tsx';

// A mock `GET storefront/appearance` answer: scenario `default` is today's look, `custom` an admin look.
const built = (
  code: string,
  name: string,
  primary: string,
  secondary: string,
  highlight: string,
) => ({
  code,
  name,
  builtIn: true,
  archived: false,
  buyerChoosable: true,
  colors: {
    primary,
    secondary,
    highlight,
    tint: '#dceae6',
    text: '#14211f',
    muted: '#52615e',
    onAccent: 'text',
  },
});
const palettes = [
  built('B', 'Trusted Teal', '#0e5a57', '#237a72', '#f2a93b'),
  built('A', 'Shared Table', '#b4462b', '#4a2545', '#66733a'),
  built('C', 'Midnight Bazaar', '#283372', '#b0305a', '#a8c56a'),
  built('D', 'Electric Bazaar', '#4b22d6', '#ff5c4d', '#ffb627'),
];
const sunrise = {
  code: 'P1',
  name: 'Sunrise Market',
  builtIn: false,
  archived: false,
  buyerChoosable: true,
  colors: {
    primary: '#7a2e0e',
    secondary: '#b5541c',
    highlight: '#f7c948',
    tint: '#fbeedc',
    text: '#2a1608',
    muted: '#6b4a34',
    onAccent: 'text',
  },
};
const scenario = new URLSearchParams(location.search).get('s') ?? 'default';
const body =
  scenario === 'custom'
    ? {
        defaultPalette: 'P1',
        buyerChoice: true,
        palettes: [...palettes, sunrise],
        shape: { radii: { card: 2, tile: 6, hero: 8 }, textScale: 1.08 },
      }
    : {
        defaultPalette: 'B',
        buyerChoice: true,
        palettes,
        shape: { radii: { card: 5, tile: 14, hero: 18 }, textScale: 1 },
      };
// Font scenarios: the admin's choices (Lora headings, Inter body, IBM Plex Sans Arabic for Persian,
// Cairo for Arabic) on an English, a Persian and an Arabic page. `next/font` does not run under Vite,
// so the files are loaded with plain @font-face and the `--font-*` variables name the families.
const fontScenario = /^fonts-(en|fa|ar)$/u.exec(scenario)?.[1] as 'en' | 'fa' | 'ar' | undefined;
const FONT_FILES: Record<string, [string, number[]]> = {
  Lora: ['lora-latin', [600, 700]],
  Inter: ['inter-latin', [400, 500, 600, 700]],
  'IBM Plex Sans Arabic': ['ibm-plex-sans-arabic-arabic', [400, 500, 600, 700]],
  Cairo: ['cairo-arabic', [400, 500, 600, 700]],
};
if (fontScenario !== undefined) {
  const css = Object.entries(FONT_FILES)
    .flatMap(([family, [file, weights]]) =>
      weights.map((w) => {
        const url = new URL(`../../src/i18n/font-files/${file}-${w}-normal.woff2`, import.meta.url)
          .href;
        return `@font-face{font-family:'${family}';font-weight:${w};src:url('${url}') format('woff2')}`;
      }),
    )
    .join('\n');
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  for (const [v, family] of [
    ['--font-lora', 'Lora'],
    ['--font-inter', 'Inter'],
    ['--font-plex-arabic', 'IBM Plex Sans Arabic'],
    ['--font-cairo', 'Cairo'],
  ] as const) {
    document.documentElement.style.setProperty(v, `'${family}'`);
  }
  document.documentElement.lang = fontScenario;
  document.documentElement.dir = fontScenario === 'en' ? 'ltr' : 'rtl';
}
const SAMPLE = {
  en: {
    h: 'Lamb shoulder 1 kg',
    p: 'Certified halal. Delivered Tuesday from Brisbane.',
    price: '$24.90',
  },
  fa: {
    h: 'گوشت شانهٔ بره، یک کیلو',
    p: 'گواهی حلال دارد. سه‌شنبه از بریزبن ارسال می‌شود.',
    price: '$24.90 · ۲۴٫۹۰',
  },
  ar: {
    h: 'كتف ضأن، كيلوغرام',
    p: 'معتمد حلال. يصل يوم الثلاثاء من بريزبن.',
    price: '$24.90 · ٢٤٫٩٠',
  },
};
const look = lookOf(
  fontScenario === undefined
    ? body
    : {
        ...body,
        fonts: { enHeading: 'lora', enBody: 'inter', fa: 'plex-arabic', ar: 'cairo' },
      },
);
const palette = effectivePalette(look, null);
const root = document.documentElement;
for (const [k, v] of Object.entries(rootTokens(look, palette))) root.style.setProperty(k, v);
const attr = paletteAttribute(palette);
if (attr) root.dataset.palette = attr;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <AppearanceProvider look={look}>
      <StoreProvider
        cartSource={SAMPLE_CART_SOURCE}
        initialLiveCart={null}
        photoBase={null}
        departments={{}}
        initialDeliverTo={null}
        deliverGuess={null}
        live={false}
      >
        <div className="page">
          <Header delivery={{ label: 'Brisbane' }} />
          <div className="state prefs" style={{ padding: 24 }}>
            {fontScenario === undefined ? null : (
              <div
                style={{
                  border: '1px solid var(--sf-mist)',
                  borderRadius: 'var(--sf-radius-card)',
                  padding: 16,
                  marginBottom: 16,
                  maxWidth: 420,
                }}
              >
                <h2 style={{ fontFamily: 'var(--sf-font-head)', fontWeight: 700, fontSize: 22 }}>
                  {SAMPLE[fontScenario].h}
                </h2>
                <p style={{ fontFamily: 'var(--sf-font-body)', fontSize: 15, margin: '8px 0' }}>
                  {SAMPLE[fontScenario].p}
                </p>
                <strong style={{ fontFamily: 'var(--sf-font-body)', fontWeight: 600 }}>
                  {SAMPLE[fontScenario].price}
                </strong>
              </div>
            )}
            <h1>Personalization</h1>
            <PalettePicker initial={palette.code} />
            <div style={{ display: 'flex', gap: 12, marginTop: 16 }}>
              <button className="btn" type="button">
                Add to cart
              </button>
              <button
                className="btn"
                type="button"
                style={{ borderRadius: 'var(--sf-radius-tile)' }}
              >
                Tile corner
              </button>
            </div>
          </div>
        </div>
      </StoreProvider>
    </AppearanceProvider>
  </NextIntlClientProvider>,
);
