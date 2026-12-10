import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DANGEROUS_GOODS_CLASSES, STORAGE_TEMPERATURES } from '@mondapac/shared-kernel';

// The seller and admin panels do not import the shared kernel, so each keeps its own copy of the
// storage temperature and dangerous goods codes (core group plan, phase 1). This test keeps the
// copies, and the option names in each panel's messages, equal to the kernel lists the API checks.

const repo = join(__dirname, '..', '..', '..');
const PANELS = [
  {
    name: 'seller',
    file: 'apps/seller/src/catalog/shipping-safety.ts',
    messages: 'apps/seller/messages/en.json',
    section: ['catalog', 'edit', 'shipping-safety'],
  },
  {
    name: 'admin',
    file: 'apps/admin/src/catalog/product-form/shipping-safety.ts',
    messages: 'apps/admin/messages/en.json',
    section: ['catalog', 'productForm', 'shipping-safety'],
  },
] as const;

/** The string items of `export const <name> = [ ... ] as const;` in a panel file. */
function listIn(source: string, name: string): string[] {
  const match = new RegExp(`export const ${name} = \\[([^\\]]*)\\] as const;`).exec(source);
  if (match === null) throw new Error(`${name} not found`);
  return [...match[1]!.matchAll(/'([^']*)'/g)].map((item) => item[1]!);
}

describe.each(PANELS)('the $name panel copy of the goods handling lists', (panel) => {
  const source = readFileSync(join(repo, panel.file), 'utf8');
  const messages = JSON.parse(readFileSync(join(repo, panel.messages), 'utf8')) as Record<
    string,
    unknown
  >;
  const section = panel.section.reduce<Record<string, unknown>>(
    (at, key) => at[key] as Record<string, unknown>,
    messages,
  );

  it('lists the kernel storage temperatures, in the same order', () => {
    expect(listIn(source, 'STORAGE_TEMPERATURES')).toEqual([...STORAGE_TEMPERATURES]);
  });

  it('lists the kernel dangerous goods classes, in the same order', () => {
    expect(listIn(source, 'DANGEROUS_GOODS_CLASSES')).toEqual([...DANGEROUS_GOODS_CLASSES]);
  });

  it('names every code in its messages', () => {
    expect(Object.keys(section['temperature-option'] as object)).toEqual([...STORAGE_TEMPERATURES]);
    expect(Object.keys(section['dangerous-goods-option'] as object)).toEqual([
      ...DANGEROUS_GOODS_CLASSES,
    ]);
  });
});
