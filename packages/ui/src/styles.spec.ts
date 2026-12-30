import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('the shared CSS', () => {
  it('places nothing by left or right, except a transform with its right-to-left twin', () => {
    const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
    // Fields of a right-to-left page stay on its right although a Latin text in them reads from the
    // left; no logical value of text-align says that.
    const fields = /\[dir='rtl'\] :where\(input[^{]*\{[^}]*\}/g;
    expect(css.match(fields)).toHaveLength(2);
    const physical = css
      .replace(fields, '')
      .match(
        /^\s*(?:left|right|(?:margin|padding|border)-(?:left|right)[a-z-]*|float|text-align:\s*(?:left|right)).*$/gm,
      );
    expect(physical).toBeNull();
    for (const rule of ['mp-auth-showcase-deco', 'mp-list-refresh-bar', 'mp-nav-progress-bar']) {
      expect(css).toContain(`[dir='rtl'] .${rule}`);
    }
    expect(css).toMatch(/\.mp-chart \{\s*direction: ltr;/);
  });

  it('keeps what the sidebar list holds inside the list, so no second scrollbar appears', () => {
    // Measured in a real browser by packages/storefront-e2e/panel-menu-scroll.e2e.ts.
    const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.mp-scroll-fade \{[^}]*position: relative;/);
  });
});
