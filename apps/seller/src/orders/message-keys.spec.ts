import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// BUG-025: the bulk packing slips page showed raw keys ("orders.slip.many-none") because the page
// asked for keys the catalogue never had. Every full "orders." key written as a string literal in
// the Orders pages and components must exist in messages/en.json.

const root = resolve(__dirname, '../..');
const messages = JSON.parse(readFileSync(join(root, 'messages/en.json'), 'utf8')) as Record<
  string,
  unknown
>;
const has = (key: string): boolean => {
  let node: unknown = messages;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null || !(part in node)) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return true;
};
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx$/.test(name) && !/\.spec\./.test(name) ? [path] : [];
  });

describe('seller Orders message keys', () => {
  it('every literal "orders.…" key exists in en.json', () => {
    const missing: string[] = [];
    for (const file of [
      ...files(join(root, 'app/(shell)/orders')),
      ...files(join(root, 'src/orders')),
    ]) {
      const source = readFileSync(file, 'utf8');
      for (const [, key] of source.matchAll(/'(orders\.[a-z0-9][\w.-]*[a-z0-9])'/g)) {
        if (key !== undefined && !has(key)) missing.push(`${file.replace(root, '')}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
