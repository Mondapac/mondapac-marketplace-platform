import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import palettes from '../../test/appearance-shots/palettes.json';

// The four built-in palettes exist in three places: the API domain (what the admin shows), the buyer
// site's CSS (what buyers get) and the screenshot fixture. They must stay equal.
const root = join(__dirname, '../../../..');
const css = readFileSync(join(root, 'apps/web/app/globals.css'), 'utf8');

const block = (code: string): string => {
  const selector = code === 'B' ? ':root {' : `:root[data-palette='${code}'] {`;
  const start = css.indexOf(selector);
  expect(start, `palette ${code} block`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('}', start));
};
const token = (body: string, name: string): string | undefined =>
  new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`, 'u').exec(body)?.[1]?.toLowerCase();

describe('built-in palettes', () => {
  it('match apps/web/app/globals.css', () => {
    for (const p of palettes) {
      const body = block(p.code);
      expect({ code: p.code, ...pick(body) }).toEqual({
        code: p.code,
        primary: p.colors.primary,
        secondary: p.colors.secondary,
        highlight: p.colors.highlight,
        tint: p.colors.tint,
        text: p.colors.text,
        muted: p.colors.muted,
      });
    }
  });

  it('match the API domain source', () => {
    const api = readFileSync(
      join(root, 'apps/api/src/modules/storefront/domain/appearance-look.ts'),
      'utf8',
    );
    for (const p of palettes) {
      expect(api).toContain(`code: '${p.code}'`);
      expect(api).toContain(`name: '${p.name}'`);
      for (const value of Object.values(p.colors)) expect(api).toContain(`'${value}'`);
    }
  });
});

function pick(body: string) {
  return {
    primary: token(body, '--sf-teal'),
    secondary: token(body, '--sf-lagoon'),
    highlight: token(body, '--sf-saffron'),
    tint: token(body, '--sf-mist'),
    text: token(body, '--sf-ink'),
    muted: token(body, '--sf-slate'),
  };
}
