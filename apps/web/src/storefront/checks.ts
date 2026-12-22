type Json = Readonly<Record<string, unknown>>;

// The checks every buyer-site read applies to what the API answers: an object is a plain object,
// text is a trimmed non-empty string cut to a length, a link is a site path or https only.

export const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const textOf = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' && value.trim() !== ''
    ? Array.from(value).slice(0, max).join('')
    : undefined;

/**
 * A site path (`/offers`, never `//host`) or an https link; anything else is dropped. A site path
 * holds no white space or control character: a browser drops a tab or line break from a URL, so
 * `/<tab>/host` would become `//host` (Hassan, PR 1752).
 */
export function safeHref(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  // eslint-disable-next-line no-control-regex
  if (/^\/(?![/\\])[^\s\u0000-\u001f\u007f]*$/u.test(value)) return value;
  if (value.startsWith('/')) return undefined;
  try {
    return new URL(value).protocol === 'https:' ? value : undefined;
  } catch {
    return undefined;
  }
}
