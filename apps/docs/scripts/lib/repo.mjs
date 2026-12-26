import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const DOCS = resolve(import.meta.dirname, '../..');
export const REPO = resolve(DOCS, '../..');
export const CONTENT = join(DOCS, 'src/content/docs');

const SKIP = new Set(['node_modules', '.next', 'dist', 'generated']);

/** Every file under a folder, without build output. */
export function walk(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : walk(join(folder, entry.name));
    return [join(folder, entry.name)];
  });
}
