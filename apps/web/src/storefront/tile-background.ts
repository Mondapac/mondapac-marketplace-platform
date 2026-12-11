// The colour behind a photo on a product tile (photo studio phase 3j; `GET catalog/photo-tile`).
// The API answers the Market's studio background as #RRGGBB, or null while the studio is off. It
// is read again here before it reaches a page: only a plain six-digit hex is ever written into the
// page's style, so a bad answer leaves the tile its own colour and nothing else.

const HEX = /^#[0-9A-Fa-f]{6}$/u;

/** The tile background of an API answer; null (the tile keeps its colour) when it is not one. */
export function tileBackgroundOf(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const value = (body as { readonly backgroundHex?: unknown }).backgroundHex;
  return typeof value === 'string' && HEX.test(value) ? value.toUpperCase() : null;
}
