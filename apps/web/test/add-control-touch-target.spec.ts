import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The round add button and the stepper must be at least 44 by 44 CSS pixels on touch screens
// (the WCAG 2.5.5 minimum). jsdom does no layout, so this reads the stylesheet rule.
const css = readFileSync(join(__dirname, '../app/globals.css'), 'utf8');

describe('add button touch target', () => {
  const block =
    /@media \(max-width: 520px\), \(pointer: coarse\) \{\s*\.addb \{[\s\S]*?\n\}\n/u.exec(css)?.[0];

  it('has a rule for narrow and touch screens', () => {
    expect(block).toBeDefined();
  });

  it('makes the control and each stepper button at least 44px', () => {
    expect(block).toMatch(/\.addb \{\s*height: 44px;/u);
    expect(block).toMatch(/\.addb\.one \{\s*width: 44px;/u);
    // the stepper has a 1px border all round: its buttons are 44 inside a 46px bar
    expect(block).toMatch(/\.addb\.step button \{\s*width: 44px;\s*height: 44px;/u);
  });

  it('leaves room for the 44px button beside the special-price badge', () => {
    expect(block).toMatch(
      /\.tile:has\(\.seal, \.seals\) > \.badge \{\s*max-width: calc\(100% - 68px\);/u,
    );
  });
});
