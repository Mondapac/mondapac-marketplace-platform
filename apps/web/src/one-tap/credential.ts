const MAX_EMAIL = 320;

/**
 * The address in Google's answer, to show it to the buyer it belongs to; null when it has none. It
 * is read only for the screen: the API checks the answer itself and never takes the address from us.
 */
export function emailIn(credential: string): string | null {
  try {
    const part = (credential.split('.')[1] ?? '').replaceAll('-', '+').replaceAll('_', '/');
    const bytes = Uint8Array.from(atob(part), (char) => char.charCodeAt(0));
    const { email } = JSON.parse(new TextDecoder().decode(bytes)) as { email?: unknown };
    return typeof email === 'string' && email.includes('@') && email.length <= MAX_EMAIL
      ? email
      : null;
  } catch {
    return null;
  }
}
