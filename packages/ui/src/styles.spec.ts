import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('the shared CSS', () => {
  it('places nothing by left or right, except a transform with its right-to-left twin', () => {
    const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
    const physical = css.match(
      /^\s*(?:left|right|(?:margin|padding|border)-(?:left|right)[a-z-]*|float|text-align:\s*(?:left|right)).*$/gm,
    );
    expect(physical).toBeNull();
    for (const rule of ['mp-auth-showcase-deco', 'mp-list-refresh-bar', 'mp-nav-progress-bar']) {
      expect(css).toContain(`[dir='rtl'] .${rule}`);
    }
    expect(css).toMatch(/\.mp-chart \{\s*direction: ltr;/);
  });
});
