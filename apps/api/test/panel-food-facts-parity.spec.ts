import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FOOD_FACTS_ATTRIBUTES,
  FOOD_FACTS_FIELDS,
  LEGAL_CLAIM_DIETS,
  NUTRIENT_FIELDS,
} from '@mondapac/shared-kernel';

// The panels do not import the shared kernel, so the Food facts card of packages/ui keeps its own
// copy of the codes (diet and allergen plan, DA3). This test keeps that copy equal to the kernel
// lists the API checks.

const repo = join(__dirname, '..', '..', '..');
const source = readFileSync(join(repo, 'packages/ui/src/food-facts/food-facts-codes.ts'), 'utf8');

/** The string items of `export const <name> = [ ... ] as const;`. */
function listIn(name: string): string[] {
  const match = new RegExp(`export const ${name} = \\[([^\\]]*)\\] as const;`).exec(source);
  if (match === null) throw new Error(`${name} not found`);
  return [...match[1]!.matchAll(/'([^']*)'/g)].map((item) => item[1]!);
}

/** The `key: 'value'` pairs of `export const <name> = { ... } as const;`. */
function mapIn(name: string): Record<string, string> {
  const match = new RegExp(`export const ${name} = \\{([^}]*)\\} as const;`).exec(source);
  if (match === null) throw new Error(`${name} not found`);
  return Object.fromEntries(
    [...match[1]!.matchAll(/(\w+): '([^']*)'/g)].map((item) => [item[1]!, item[2]!]),
  );
}

describe('the panel copy of the Food facts codes', () => {
  it('names the kernel field codes', () => {
    expect(mapIn('FOOD_FIELDS')).toEqual({ ...FOOD_FACTS_FIELDS });
  });

  it('lists the kernel nutrient codes, in label order', () => {
    expect(listIn('NUTRIENT_CODES')).toEqual(Object.values(NUTRIENT_FIELDS));
  });

  it('lists every attribute of the group, in the same order', () => {
    expect(listIn('FOOD_FACTS_ATTRIBUTES')).toEqual([...FOOD_FACTS_ATTRIBUTES]);
  });

  it('lists the legal-claim diets', () => {
    expect(listIn('LEGAL_CLAIM_DIETS')).toEqual([...LEGAL_CLAIM_DIETS]);
  });
});
