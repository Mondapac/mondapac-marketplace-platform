import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { AppearancePanel } from '../../src/appearance/appearance-panel.tsx';
import type { LogoAnswer } from '../../src/appearance/types.ts';
import type { LookAnswer, PaletteColors, PaletteRow } from '../../src/appearance/look-types.ts';

// Scenarios: `empty`, `filled` (main, mark and footer logo), `conflict` (a save is refused).
const scenario = new URLSearchParams(window.location.search).get('s') ?? 'empty';
const pic = (imageId: string, width: number, height: number) => ({ imageId, width, height });
const filled: LogoAnswer = {
  version: 3,
  main: pic('11111111-1111-4111-8111-111111111111', 400, 80),
  mark: pic('22222222-2222-4222-8222-222222222222', 128, 128),
  footer: pic('33333333-3333-4333-8333-333333333333', 400, 80),
  footerEnabled: true,
  altText: 'Mondapac halal marketplace',
};
const empty: LogoAnswer = {
  version: 0,
  main: null,
  mark: null,
  footer: null,
  footerEnabled: false,
  altText: null,
};
// Panel code writes no raw colour, so the sample colours are built from their digits.
const h = (digits: string) => `#${digits}`;
const colors = (
  primary: string,
  secondary: string,
  highlight: string,
  tint: string,
  text: string,
  muted: string,
  onAccent: 'white' | 'text',
): PaletteColors => ({ primary, secondary, highlight, tint, text, muted, onAccent });
const builtIn = (code: string, name: string, c: PaletteColors): PaletteRow => ({
  code,
  name,
  builtIn: true,
  archived: false,
  buyerChoosable: code !== 'D',
  colors: c,
});
const BUILT_IN = [
  builtIn(
    'B',
    'Trusted Teal',
    colors(h('0e5a57'), h('237a72'), h('f2a93b'), h('dceae6'), h('14211f'), h('52615e'), 'text'),
  ),
  builtIn(
    'A',
    'Shared Table',
    colors(h('b4462b'), h('4a2545'), h('66733a'), h('efe3cf'), h('2b201b'), h('6b5a4e'), 'white'),
  ),
  builtIn(
    'C',
    'Midnight Bazaar',
    colors(h('283372'), h('b0305a'), h('a8c56a'), h('e4e2f1'), h('151831'), h('5a5c72'), 'text'),
  ),
  builtIn(
    'D',
    'Electric Bazaar',
    colors(h('4b22d6'), h('ff5c4d'), h('ffb627'), h('e8e1ff'), h('170b3b'), h('5b5478'), 'text'),
  ),
];
const look: LookAnswer = {
  version: scenario === 'empty' ? 0 : 2,
  defaultPalette: 'B',
  buyerChoice: true,
  palettes:
    scenario === 'empty'
      ? BUILT_IN
      : [
          ...BUILT_IN,
          {
            code: 'P1',
            name: 'Ramadan Gold',
            builtIn: false,
            archived: false,
            buyerChoosable: true,
            colors: colors(
              h('7a4a0a'),
              h('235c4b'),
              h('e9c46a'),
              h('f6ecd2'),
              h('241a0b'),
              h('5b4a32'),
              'text',
            ),
          },
        ],
  corners: scenario === 'empty' ? 'soft' : 'round',
  textSize: 'standard',
  radii: scenario === 'empty' ? { card: 5, tile: 14, hero: 18 } : { card: 10, tile: 20, hero: 24 },
  fonts: { enHeading: 'default', enBody: 'default', fa: 'default', ar: 'default' },
};
globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url, 'http://x').pathname.replace(/^\/api\//, '');
  const json = (status: number, body: unknown) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  if (init?.method === 'PUT') {
    return json(409, { code: 'storefront.conflict' });
  }
  if (path.endsWith('/look') && !init?.method)
    return json(200, {
      ...look,
      version: look.version + 1,
      shape: { corners: look.corners, textSize: look.textSize, radii: look.radii, textScale: 1 },
    });
  if (path.endsWith('/logo') && !init?.method) return json(200, { ...filled, version: 4 });
  return json(200, {});
};
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <div style={{ maxWidth: 1080, margin: '0 auto', padding: 16 }}>
      <AppearancePanel
        initial={scenario === 'empty' ? empty : filled}
        initialLook={look}
        canManage
        csrfToken="csrf"
      />
    </div>
  </NextIntlClientProvider>,
);
