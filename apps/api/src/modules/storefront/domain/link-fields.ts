import { href, problem, sitePath, text, type Problems } from './fields';

// The checks a document of site links shares (the footer, the mega menus): plain one-line texts,
// site paths and outside links, and ids that are unique in the document. Pure.

/** Markup characters: a text of these documents is shown as plain text, so it never holds a tag. */
export const MARKUP = /[<>]/u;

/** A plain one-line text of 1..max characters with no markup. */
export function plain(
  problems: Problems,
  path: string,
  value: unknown,
  max: number,
  optional = false,
): string | null {
  const checked = text(problems, path, value, max, optional);
  if (checked !== null && MARKUP.test(checked)) {
    problem(problems, path, 'markup');
    return null;
  }
  return checked;
}

export function flag(problems: Problems, path: string, value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  problem(problems, path, value === undefined ? 'required' : 'type');
  return null;
}

/** An outside link: `https`, a host, no user name or password, no port, at most `max` long. */
export function externalUrl(
  problems: Problems,
  path: string,
  value: unknown,
  max: number,
): string | null {
  if (typeof value === 'string' && value.length > max) {
    problem(problems, path, 'length');
    return null;
  }
  if (typeof value === 'string' && !value.startsWith('https://')) {
    problem(problems, path, 'format');
    return null;
  }
  const checked = href(problems, path, value);
  if (checked === null) return null;
  const url = new URL(checked);
  // Kept only as sent: a URL the parser rewrites (case, encoding, dots, a lone host) is refused,
  // so what the admin reviewed is what buyers open, and the stored form is never longer.
  if (url.port !== '' || checked !== value || MARKUP.test(checked)) {
    problem(problems, path, 'format');
    return null;
  }
  return checked;
}

/** A site path with no `//` anywhere: never a protocol-relative address, never an empty segment. */
export function ownPath(problems: Problems, path: string, value: unknown): string | null {
  if (typeof value !== 'string' || !sitePath(value) || value.includes('//')) {
    problem(problems, path, value === undefined ? 'required' : 'format');
    return null;
  }
  return value;
}

/** Records `id`; a second use of it is a `duplicate`. */
export function unique(
  problems: Problems,
  path: string,
  seen: Set<string>,
  id: string | null,
): void {
  if (id === null) return;
  if (seen.has(id)) problem(problems, path, 'duplicate');
  seen.add(id);
}
