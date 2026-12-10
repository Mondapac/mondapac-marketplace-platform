import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NET_QUANTITY_AMOUNT_MAX, NET_QUANTITY_UNITS } from '@mondapac/shared-kernel';

// The seller and admin panels do not import the shared kernel, so each keeps its own copy of the
// net quantity units and limit (core group plan, phase 2). This test keeps the copies, and the unit
// names in each panel's messages, equal to the kernel list the API checks.

const repo = join(__dirname, '..', '..', '..');
const PANELS = [
  {
    name: 'seller',
    file: 'apps/seller/src/catalog/variant-fields.ts',
    messages: 'apps/seller/messages/en.json',
    section: ['catalog', 'edit', 'net-quantity'],
  },
  {
    name: 'admin',
    file: 'apps/admin/src/catalog/product-form/variant-fields.ts',
    messages: 'apps/admin/messages/en.json',
    section: ['catalog', 'productForm', 'net-quantity'],
  },
] as const;

describe.each(PANELS)('the $name panel copy of the net quantity units', (panel) => {
  const source = readFileSync(join(repo, panel.file), 'utf8');
  const messages = JSON.parse(readFileSync(join(repo, panel.messages), 'utf8')) as Record<
    string,
    unknown
  >;
  const section = panel.section.reduce<Record<string, unknown>>(
    (at, key) => at[key] as Record<string, unknown>,
    messages,
  );

  it('lists the kernel units, in the same order, with the same largest amount', () => {
    const match = /export const NET_QUANTITY_UNITS = \[([^\]]*)\] as const;/.exec(source);
    expect([...match![1]!.matchAll(/'([^']*)'/g)].map((item) => item[1])).toEqual([
      ...NET_QUANTITY_UNITS,
    ]);
    const max = /export const NET_QUANTITY_AMOUNT_MAX = ([\d_]+);/.exec(source);
    expect(Number(max![1]!.replaceAll('_', ''))).toBe(NET_QUANTITY_AMOUNT_MAX);
  });

  it('names every unit in its messages', () => {
    expect(Object.keys(section['unit-option'] as object)).toEqual([...NET_QUANTITY_UNITS]);
  });
});
