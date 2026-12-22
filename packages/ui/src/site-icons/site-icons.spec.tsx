import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { isSiteIconKey, SITE_ICON_KEYS, SiteGlyph } from './site-icons.tsx';

describe('site icons', () => {
  it('draws every key as a decorative svg with shapes', () => {
    for (const key of SITE_ICON_KEYS) {
      const html = renderToStaticMarkup(<SiteGlyph name={key} />);
      expect(html).toContain('aria-hidden="true"');
      expect(html).toMatch(/<(path|circle|rect)\b/u);
    }
  });

  it('treats unknown and inherited names as not icons', () => {
    for (const value of ['tax', '', 'constructor', 'toString', '__proto__', 3, null]) {
      expect(isSiteIconKey(value)).toBe(false);
    }
    expect(isSiteIconKey('truck')).toBe(true);
  });
});
