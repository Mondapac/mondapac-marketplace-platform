// The order summary stays inside its card (john, 31 Dec 2026). A grid without a named column grows to
// its widest line that cannot break, so one long seller name pushed every price past the edge. jsdom
// has no layout: the rules are read here, and packages/storefront-e2e/checkout-summary-fits.e2e.ts
// measures the page in a browser.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(import.meta.dirname, '../app/globals.css'), 'utf8');
const rule = (selector: string) =>
  css.match(new RegExp(`^${selector.replaceAll('.', '\\.')} \\{([^}]*)\\}`, 'm'))?.[1] ?? '';

describe('order summary, order list and order page cards', () => {
  it.each(['.cs', '.sgs', '.sgrp', '.ac-card', '.ac-ob', '.ac-part'])(
    '%s names a column that may shrink',
    (selector) => {
      expect(rule(selector)).toContain('grid-template-columns: minmax(0, 1fr);');
    },
  );

  it.each(['.cs', '.ac-row h2', '.ac-ob', '.dgh b'])(
    '%s breaks a word too long for it',
    (selector) => {
      expect(rule(selector)).toContain('overflow-wrap: anywhere;');
    },
  );

  it('leaves the words of an account card whole: the amounts of an invoice are in one', () => {
    expect(rule('.ac-card')).not.toContain('overflow-wrap');
  });

  it('wraps a long seller name instead of keeping it on one line', () => {
    expect(rule('.sgh strong')).toContain('overflow-wrap: anywhere;');
    expect(rule('.sgh strong')).not.toContain('nowrap');
  });
});
