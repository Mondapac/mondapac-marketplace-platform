const SHOWN = /^[a-z0-9]$/;
const SHOWN_TLD = /^[a-z0-9-]{1,24}$/;

/**
 * A Seller Owner's sign-in address masked for the admin seller page (seller page v2, phase 3):
 * the first character of the local part and of the domain, then `***`, and the top-level domain:
 * `sara@gmail.com` becomes `s***@g***.com`. Plain ASCII (a character outside `[a-z0-9]` shows as
 * `*`), so the value needs no escaping and never carries the full address. Same shape as the
 * identity module's mask for mail notices; kept here because `sellers` may not import identity's
 * domain.
 */
export function maskOwnerEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  const at = normalized.lastIndexOf('@');
  if (at < 1) return '***';
  const first = (value: string): string => {
    const char = Array.from(value)[0] ?? '';
    return SHOWN.test(char) ? char : '*';
  };
  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const tld = dot < 0 ? '' : domain.slice(dot + 1);
  const shownTld = dot < 0 ? '' : SHOWN_TLD.test(tld) ? `.${tld}` : '.***';
  return `${first(local)}***@${first(domain)}***${shownTld}`;
}
