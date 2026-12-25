import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('./fonts.css', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const faces = [...css.matchAll(/@font-face \{([^}]*)\}/g)].map((match) => match[1] ?? '');
const familyOf = (face: string) => /font-family: '([^']+)'/.exec(face)?.[1];
const stack = (lang: string) =>
  new RegExp(`html\\[lang\\|='${lang}'\\][^{]*\\{\\s*--mp-font-family-sans:([^;]+);`).exec(
    css,
  )?.[1];

describe('panel fonts', () => {
  it('serves every face from our own files, swapped in and only for its letters', () => {
    expect(faces.length).toBeGreaterThan(0);
    for (const face of faces) {
      const file = /url\('(\.\/files\/[^']+\.woff2)'\)/.exec(face)?.[1];
      expect(existsSync(new URL(file ?? 'missing', import.meta.url)), file).toBe(true);
      expect(face).toContain('font-display: swap');
      expect(face).toContain('unicode-range:');
    }
    expect(css).not.toMatch(/https?:/);
  });

  it('keeps no file without a face, and a licence for each family', () => {
    const files = readdirSync(new URL('./files', import.meta.url));
    for (const file of files.filter((name) => name.endsWith('.woff2'))) {
      expect(css).toContain(file);
    }
    const families = new Set(
      faces.map((face) => familyOf(face)?.toLowerCase().replaceAll(' ', '-')),
    );
    for (const family of families) expect(files).toContain(`LICENSE-${family}.txt`);
  });

  it.each([
    ['fa', 'Vazirmatn'],
    ['ar', 'Noto Sans Arabic'],
    ['hi', 'Noto Sans Devanagari'],
    ['ru', 'Noto Sans'],
    ['el', 'Noto Sans'],
  ])('puts the font of %s first', (lang, family) => {
    expect(stack(lang)?.trim().startsWith(`'${family}'`)).toBe(true);
    expect(faces.filter((face) => familyOf(face) === family).length).toBeGreaterThanOrEqual(4);
  });

  it('leaves an English page, and a field in another language on it, as they are', () => {
    // Only the page's own language picks a font, and the default is the token's.
    const selectors = css.match(/^[^\s@/*}].*\[lang.*$/gm) ?? [];
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) expect(selector).toMatch(/^html\[lang\|='[a-z]+'\][,\s{]*$/);
    expect(stack('en')).toBeUndefined();
    expect(faces.map(familyOf)).not.toContain('IBM Plex Sans');
    expect(styles).toContain('font-family: var(--mp-font-family-sans);');
  });
});
