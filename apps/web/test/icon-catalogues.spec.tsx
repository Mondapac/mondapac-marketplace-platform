import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SHOWCASE_ICON_KEYS, ShowcaseGlyph } from '@mondapac/ui/showcase-icons';
import { SITE_ICON_KEYS, siteIconShape } from '@mondapac/ui/site-icons';
import { ICON_PATHS, type IconName } from '../src/icons/icon-paths.tsx';

// The admin's pickers draw icons from catalogues in packages/ui; the buyer app draws its own
// copy (icon-paths.tsx). These checks fail when the two drift, so an admin never picks a shape
// that looks different on the site.
const inner = (node: unknown) => renderToStaticMarkup(<svg>{node as never}</svg>);

describe('the admin icon catalogues match the storefront drawings', () => {
  it('draws every site icon exactly as the buyer app does', () => {
    for (const key of SITE_ICON_KEYS) {
      expect(inner(siteIconShape(key)), key).toBe(inner(ICON_PATHS[key as IconName]));
    }
  });

  it('keeps the earlier showcase keys on the shapes the site drew before', () => {
    const earlier: Record<string, IconName> = {
      flame: 'bolt',
      percent: 'tag',
      star: 'spark',
      new: 'leaf',
      brand: 'store',
    };
    for (const [key, name] of Object.entries(earlier)) {
      const html = renderToStaticMarkup(<ShowcaseGlyph name={key as never} />);
      expect(html, key).toContain(inner(ICON_PATHS[name]).replace(/^<svg>|<\/svg>$/gu, ''));
    }
  });

  it('draws the other showcase icons as the buyer app does', () => {
    const same = SHOWCASE_ICON_KEYS.filter((key) => Object.hasOwn(ICON_PATHS, key));
    expect(same.length).toBeGreaterThan(10);
    for (const key of same) {
      const html = renderToStaticMarkup(<ShowcaseGlyph name={key} />);
      expect(html, key).toContain(
        inner(ICON_PATHS[key as IconName]).replace(/^<svg>|<\/svg>$/gu, ''),
      );
    }
  });
});
