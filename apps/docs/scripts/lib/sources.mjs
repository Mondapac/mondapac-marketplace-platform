// `sources` of a page: which code it describes, and whether a change touches it.
import { matchesGlob } from 'node:path';

/** Tests and other languages never change what a page says. */
const IGNORED = /(\.(spec|test)\.[a-z]+$)|(\/messages\/(?!en\.json$)[^/]+$)/;

export function parseSource(source) {
  const [path, part] = source.split('#');
  return { path, part: part === undefined ? null : part.split('.') };
}

const partOf = (text, part) => {
  try {
    return JSON.stringify(part.reduce((value, key) => value?.[key], JSON.parse(text)));
  } catch {
    return undefined;
  }
};

/**
 * The sources of a page that a change touches.
 * @param {string[]} sources
 * @param {{ files: string[], before: (path: string) => string | null, after: (path: string) => string | null }} change
 */
export function touchedSources(sources, { files, before, after }) {
  const changed = files.filter((file) => !IGNORED.test(file));
  return sources.filter((source) => {
    const { path, part } = parseSource(source);
    if (part === null) return changed.some((file) => file === path || matchesGlob(file, path));
    return (
      changed.includes(path) && partOf(before(path) ?? '', part) !== partOf(after(path) ?? '', part)
    );
  });
}
