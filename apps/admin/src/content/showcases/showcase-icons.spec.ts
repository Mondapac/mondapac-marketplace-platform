import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import messages from '../../../messages/en.json';
import { SHOWCASE_ICONS } from './showcase-types.ts';

describe('showcase icons', () => {
  it('match the list the API accepts', () => {
    const source = readFileSync(
      resolve(__dirname, '../../../../api/src/modules/storefront/domain/showcases.ts'),
      'utf8',
    );
    const block = /export const SHOWCASE_ICONS = \[([^\]]*)\]/u.exec(source)?.[1] ?? '';
    const apiKeys = [...block.matchAll(/'([^']+)'/gu)].map((m) => m[1]);
    expect([...SHOWCASE_ICONS]).toEqual(apiKeys);
  });

  it('have a name in the panel messages', () => {
    const names = (
      messages as { content: { showcases: { editor: { icons: Record<string, string> } } } }
    ).content.showcases.editor.icons;
    for (const key of SHOWCASE_ICONS) expect(names[key], key).toBeTruthy();
  });
});
