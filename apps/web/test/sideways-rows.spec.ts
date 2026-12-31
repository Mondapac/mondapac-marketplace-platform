// A row that slides sideways shows no scrollbar (owner, 31 Dec 2026): Windows draws a grey bar under
// each. Every rule of the buyer site that scrolls sideways hides its bar, in both spellings, or is
// listed here with the reason. A test in a headless browser cannot see the bar, so the CSS is read.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const files = [
  'app/globals.css',
  ...readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.css'))
    .map((name) => join('src', name)),
];
const css = files
  .map((file) => readFileSync(join(root, file), 'utf8'))
  .join('\n')
  .replace(/\/\*[\s\S]*?\*\//g, '');

/** Keeps its bar: the reason. */
const WITH_BAR: Readonly<Record<string, string>> = {
  '.plan-scroll': 'a wide table: the bar is the way along it for a mouse',
  '.inv-scroll': 'a wide table: the bar is the way along it for a mouse',
  '.slider-track': 'only until its script runs and draws the arrows',
};

/** The last class of each selector whose rule holds `declaration`. */
function targets(declaration: RegExp, pseudo = ''): Set<string> {
  const found = new Set<string>();
  for (const [, selectors, body] of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    if (!declaration.test(body!)) continue;
    for (const selector of selectors!.split(',')) {
      const own = selector.trim();
      if (pseudo !== '' && !own.endsWith(pseudo)) continue;
      const last = own.slice(0, own.length - pseudo.length).match(/\S+$/)?.[0];
      if (last !== undefined) found.add(last);
    }
  }
  return found;
}

describe('rows that slide sideways', () => {
  const rows = [...targets(/overflow-x:\s*(auto|scroll)/)].filter((row) => !(row in WITH_BAR));

  it('finds the rows', () => {
    expect(rows).toEqual(expect.arrayContaining(['.sc-row', '.cats', '.pl-swipe-row', '.gtrack']));
  });

  it('hide their scrollbar', () => {
    const hidden = targets(/scrollbar-width:\s*none/);
    expect(rows.filter((row) => !hidden.has(row))).toEqual([]);
  });

  it('hide it in a browser that only knows ::-webkit-scrollbar too', () => {
    const hidden = targets(/display:\s*none/, '::-webkit-scrollbar');
    expect(rows.filter((row) => !hidden.has(row))).toEqual([]);
  });

  it('lists only rows that still keep a bar', () => {
    const all = targets(/overflow-x:\s*(auto|scroll)/);
    expect(Object.keys(WITH_BAR).filter((row) => !all.has(row))).toEqual([]);
  });
});
