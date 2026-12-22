import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { isShowcaseIconKey, SHOWCASE_ICON_KEYS, ShowcaseGlyph } from './showcase-icons.tsx';

describe('showcase icons', () => {
  it('keeps the keys earlier showcases already store', () => {
    for (const key of ['flame', 'percent', 'star', 'new', 'brand']) {
      expect(isShowcaseIconKey(key)).toBe(true);
    }
  });

  it('draws every key as a decorative svg with shapes', () => {
    for (const key of SHOWCASE_ICON_KEYS) {
      const html = renderToStaticMarkup(<ShowcaseGlyph name={key} className="ico" />);
      expect(html).toContain('aria-hidden="true"');
      expect(html).toContain('class="ico"');
      expect(html).toMatch(/<(path|circle|rect)\b/u);
    }
  });

  it('treats an unknown, retired or inherited name as not an icon', () => {
    for (const value of ['none', 'bolt', '', 'constructor', 'toString', 7, null, undefined]) {
      expect(isShowcaseIconKey(value)).toBe(false);
    }
  });
});
