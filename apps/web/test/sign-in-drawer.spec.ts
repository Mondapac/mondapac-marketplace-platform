import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8');

/** The rules of the phone and tablet media block that holds the log-in drawer. */
const drawerBlock = (): string => {
  const at = css.indexOf('the log-in dialog is a side drawer');
  expect(at).toBeGreaterThan(-1);
  const start = css.indexOf('@media (max-width: 899.98px) {', at);
  return css.slice(start, css.indexOf('\n}\n', start));
};

describe('log-in drawer (phone and tablet)', () => {
  it("uses the cart drawer's frame below the desktop edge: 380px, full width on a phone", () => {
    const block = drawerBlock();
    expect(block).toMatch(/\.ambox \{[^}]*width: min\(100%, 380px\);/);
    expect(block).toMatch(/\.ambox \{[^}]*transform: translateX\(102%\);/);
    expect(block).toMatch(/\.amw\.open \.ambox \{[^}]*transform: none;/);
    expect(css).toMatch(/\.fpanel \{[^}]*width: min\(100%, 380px\);/);
  });

  it('opens from the same edge as the cart: the left in RTL', () => {
    expect(drawerBlock()).toMatch(/:dir\(rtl\) \.ambox \{[^}]*transform: translateX\(-102%\);/);
    expect(css).toMatch(/:dir\(rtl\) \.fpanel \{[^}]*transform: translateX\(-102%\);/);
  });

  it('keeps the head in view and drops the dialog card look', () => {
    const block = drawerBlock();
    expect(block).toMatch(/\.amh \{[^}]*position: sticky;/);
    expect(block).toMatch(/\.amdlg \{[^}]*border-radius: 0;/);
  });
});
