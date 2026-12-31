// The pages a person writes, with their front matter.
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'yaml';
import { TRANSLATIONS } from '../../src/i18n.mjs';
import { CONTENT, REPO, walk } from './repo.mjs';

export function frontMatter(text) {
  const found = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  return found ? (parse(found[1]) ?? {}) : {};
}

const posix = (path) => path.replaceAll('\\', '/');

/**
 * Every English page, or only the ones under one folder (none when the folder does not exist yet).
 * The translations are under the folder of their language: `readPages(CONTENT, 'fa')`.
 * @returns {{ slug: string, path: string, data: Record<string, any>, text: string }[]}
 */
export function readPages(root = CONTENT, folder = '') {
  const start = join(root, folder);
  if (!existsSync(start)) return [];
  return walk(start)
    .filter(
      (file) =>
        /\.mdx?$/.test(file) && !posix(relative(root, file)).split('/').includes('reference'),
    )
    .filter(
      (file) => folder !== '' || !TRANSLATIONS.includes(posix(relative(root, file)).split('/')[0]),
    )
    .map((file) => ({ file, text: readFileSync(file, 'utf8') }))
    .map(({ file, text }) => ({
      slug: posix(relative(root, file))
        .replace(/\.mdx?$/, '')
        .replace(/(^|\/)index$/, ''),
      path: posix(relative(REPO, file)),
      data: frontMatter(text),
      text,
    }));
}

export const dayOf = (value) => {
  const date = value instanceof Date ? value : new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
};
