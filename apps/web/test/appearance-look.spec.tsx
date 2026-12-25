// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LOOK,
  choosablePalettes,
  effectivePalette,
  fontTokens,
  lookOf,
  paletteAttribute,
  paletteTokens,
  rootTokens,
  shapeTokens,
} from '../src/preferences/appearance.ts';
import { AppearanceProvider } from '../src/preferences/appearance-client.tsx';
import { PalettePicker } from '../src/preferences/palette-picker.tsx';
import { PALETTES, PALETTE_SWATCHES } from '../src/preferences/preferences.ts';
import messages from '../messages/en.json';

const built = (code: string, name: string) => ({
  code,
  name,
  builtIn: true,
  archived: false,
  buyerChoosable: true,
  colors: {
    primary: '#0e5a57',
    secondary: '#237a72',
    highlight: '#f2a93b',
    tint: '#dceae6',
    text: '#14211f',
    muted: '#52615e',
    onAccent: 'text',
  },
});
const custom = {
  code: 'P1',
  name: 'Sunrise',
  builtIn: false,
  archived: false,
  buyerChoosable: true,
  colors: {
    primary: '#112233',
    secondary: '#223344',
    highlight: '#ffcc00',
    tint: '#eeeeee',
    text: '#000000',
    muted: '#444444',
    onAccent: 'white',
  },
};
const answer = (over: Record<string, unknown> = {}) => ({
  version: 3,
  defaultPalette: 'B',
  buyerChoice: true,
  palettes: [
    built('B', 'Trusted Teal'),
    built('A', 'Shared Table'),
    built('C', 'Midnight Bazaar'),
    built('D', 'Electric Bazaar'),
    custom,
  ],
  shape: {
    corners: 'soft',
    textSize: 'standard',
    radii: { card: 5, tile: 14, hero: 18 },
    textScale: 1,
  },
  ...over,
});

describe('lookOf', () => {
  it('reads the API answer', () => {
    const look = lookOf(answer());
    expect(look.palettes).toHaveLength(5);
    expect(look.defaultPalette).toBe('B');
    expect(choosablePalettes(look).map((p) => p.code)).toContain('P1');
  });
  it.each([null, 'x', {}, { palettes: [], shape: {} }, answer({ palettes: [built('B', 'x')] })])(
    'falls back to today when the answer is unusable (%#)',
    (body) => {
      expect(lookOf(body)).toBe(DEFAULT_LOOK);
    },
  );
  it('drops a palette whose colour is not #rrggbb, so no stray text reaches a style', () => {
    const bad = { ...custom, colors: { ...custom.colors, primary: 'red;} body{display:none' } };
    const look = lookOf(answer({ palettes: [...answer().palettes.slice(0, 4), bad] }));
    expect(look.palettes.map((p) => p.code)).not.toContain('P1');
  });
  it('keeps built-in defaults for a bad default palette code', () => {
    expect(lookOf(answer({ defaultPalette: 'P7' })).defaultPalette).toBe('B');
  });
});

describe('the languages of the store header', () => {
  it('reads bare codes, each once, and no picker from an answer without them', () => {
    const of = (headerLanguages: unknown) => lookOf(answer({ headerLanguages })).headerLanguages;
    expect(of(['en', 'fa', 'fa', 'FA', 7, '<b>', 'fil'])).toEqual(['en', 'fa', 'fil']);
    expect(of(undefined)).toEqual([]);
    expect(of('fa')).toEqual([]);
    expect(DEFAULT_LOOK.headerLanguages).toEqual([]);
  });
});

describe('fonts', () => {
  const fonts = { enHeading: 'lora', enBody: 'inter', fa: 'plex-arabic', ar: 'noto-naskh' };
  it('reads the chosen fonts and writes their stacks, and nothing for the shipped ones', () => {
    const look = lookOf(answer({ fonts }));
    expect(look.fonts).toEqual(fonts);
    expect(fontTokens(look)).toEqual({
      '--sf-head-font': "var(--font-lora), 'Lora', Georgia, serif",
      '--sf-body-font': "var(--font-inter), 'Inter'",
      '--sf-fa-font': "var(--font-plex-arabic), 'IBM Plex Sans Arabic'",
      '--sf-ar-font': "var(--font-naskh), 'Noto Naskh Arabic'",
    });
    expect(fontTokens(DEFAULT_LOOK)).toEqual({});
    expect(fontTokens(lookOf(answer()))).toEqual({});
    const palette = effectivePalette(look, null);
    expect(rootTokens(look, palette)['--sf-body-font']).toBe("var(--font-inter), 'Inter'");
  });
  it('reads an id outside the list, for its role, as the shipped font', () => {
    const look = lookOf(
      answer({ fonts: { enHeading: 'comic-sans', enBody: 'lora', fa: 'noto-naskh', ar: 5 } }),
    );
    expect(look.fonts).toEqual({
      enHeading: 'default',
      enBody: 'default',
      fa: 'default',
      ar: 'default',
    });
    expect(lookOf(answer({ fonts: 'x' })).fonts.enBody).toBe('default');
  });
  it('keeps the style sheet stacks in step with the tokens', () => {
    const css = readFileSync(resolve(__dirname, '../app/globals.css'), 'utf8');
    for (const token of ['--sf-head-font', '--sf-body-font', '--sf-fa-font', '--sf-ar-font']) {
      expect(css).toContain(`${token}:`);
    }
  });
});

describe('palette choice', () => {
  it('uses the default when the kept choice is no longer offered', () => {
    const look = lookOf(
      answer({
        palettes: [...answer().palettes.slice(0, 4), { ...custom, buyerChoosable: false }],
      }),
    );
    expect(effectivePalette(look, 'P1').code).toBe('B');
  });
  it('uses the default for everyone when buyer choice is off', () => {
    const look = lookOf(answer({ buyerChoice: false, defaultPalette: 'P1' }));
    expect(effectivePalette(look, 'A').code).toBe('P1');
    expect(choosablePalettes(look)).toEqual([]);
  });
  it('writes tokens only for a custom palette', () => {
    const look = lookOf(answer());
    const p1 = look.palettes.find((p) => p.code === 'P1')!;
    expect(paletteTokens(p1)['--sf-teal']).toBe('#112233');
    expect(paletteTokens(p1)['--sf-on-accent']).toBe('#ffffff');
    expect(paletteAttribute(p1)).toBeUndefined();
    const a = look.palettes.find((p) => p.code === 'A')!;
    expect(paletteTokens(a)).toEqual({});
    expect(paletteAttribute(a)).toBe('A');
  });
  it('writes no token for today’s shape', () => {
    expect(shapeTokens(DEFAULT_LOOK)).toEqual({});
    const look = lookOf(
      answer({ shape: { radii: { card: 2, tile: 6, hero: 8 }, textScale: 1.08 } }),
    );
    expect(rootTokens(look, effectivePalette(look, null))).toMatchObject({
      '--sf-radius-card': '2px',
      '--sf-text-scale': '1.08',
    });
  });
});

describe('PalettePicker', () => {
  afterEach(() => {
    cleanup();
    document.documentElement.removeAttribute('style');
    delete document.documentElement.dataset.palette;
  });
  const show = (look: ReturnType<typeof lookOf>) =>
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <AppearanceProvider look={look}>
          <PalettePicker initial="B" />
        </AppearanceProvider>
      </NextIntlClientProvider>,
    );
  it('lists the allowed palettes and applies a custom one', () => {
    show(lookOf(answer()));
    fireEvent.click(screen.getByRole('radio', { name: /Sunrise/u }));
    expect(document.documentElement.style.getPropertyValue('--sf-teal')).toBe('#112233');
    fireEvent.click(screen.getByRole('radio', { name: /Shared Table/u }));
    expect(document.documentElement.style.getPropertyValue('--sf-teal')).toBe('');
    expect(document.documentElement.dataset.palette).toBe('A');
  });
  it('hides the colour section when buyer choice is off', () => {
    show(lookOf(answer({ buyerChoice: false })));
    expect(screen.queryByRole('radio')).toBeNull();
  });
  it('keeps today’s four when the API cannot be read', () => {
    show(DEFAULT_LOOK);
    expect(screen.getAllByRole('radio')).toHaveLength(4);
  });
});

describe('built-in palette colours', () => {
  // One colour per built-in palette in the buyer site, whichever way it is read: the API's answer
  // (domain/appearance-look.ts, the source of the admin and public routes) equals the swatches
  // that today's look (no API) and the style sheet use.
  const source = readFileSync(
    resolve(process.cwd(), '../api/src/modules/storefront/domain/appearance-look.ts'),
    'utf8',
  );
  it.each(PALETTES)('palette %s equals the API domain colours', (code) => {
    const block = source.slice(source.indexOf(`code: '${code}',`));
    const pick = (role: string) =>
      new RegExp(`${role}: '(#[0-9a-f]{6})'`, 'u').exec(block)![1]!.toLowerCase();
    const [primary, secondary, highlight] = PALETTE_SWATCHES[code].map((c) => c.toLowerCase());
    expect([pick('primary'), pick('secondary'), pick('highlight')]).toEqual([
      primary,
      secondary,
      highlight,
    ]);
    const fallback = DEFAULT_LOOK.palettes.find((p) => p.code === code)!.colours;
    expect([fallback.primary, fallback.secondary, fallback.highlight]).toEqual([
      primary,
      secondary,
      highlight,
    ]);
  });
});
