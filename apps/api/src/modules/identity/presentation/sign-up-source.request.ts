import type { Request } from 'express';
import { readSignUpSource, type SignUpArm, type SignUpSource } from '../domain/sign-up-source';
import { EMAIL_CODE_SOURCES, type EmailCodeSource } from '../domain/email-sign-in-code';

/** Whether the browser asks not to be tracked (`Sec-GPC: 1`): then no source and no arm is kept. */
export const refusesTracking = (request: Pick<Request, 'headers'>): boolean =>
  request.headers['sec-gpc'] === '1';

/** The two optional fields of every request that creates a customer account. */
export const SIGN_UP_SOURCE_FIELDS = ['source', 'arm'] as const;

/**
 * Splits a request body into the sign-up's `source` and `arm` and the rest, which its route checks
 * as before. A malformed or unknown value is refused also with Global Privacy Control, which then
 * drops a good one. A body that is no object is left to the route's own check.
 */
export function splitSignUpSource(
  body: unknown,
  request: Pick<Request, 'headers'>,
):
  | { readonly ok: true; readonly rest: unknown; readonly signUpSource: SignUpSource | null }
  | { readonly ok: false; readonly fields: readonly { path: string; code: string }[] } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: true, rest: body, signUpSource: null };
  }
  const own = (key: string): unknown =>
    Object.hasOwn(body, key) ? (body as Record<string, unknown>)[key] : undefined;
  const read = readSignUpSource(own('source'), own('arm'));
  if (!read.ok) return read;
  const rest = Object.fromEntries(
    Object.entries(body).filter(
      ([key]) => !(SIGN_UP_SOURCE_FIELDS as readonly string[]).includes(key),
    ),
  );
  return { ok: true, rest, signUpSource: refusesTracking(request) ? null : read.value };
}

// The provider's flow cookie also carries where the sign-up started: `-<source>` or
// `-<source>-<arm>` after the flow secret, in the alphabet `readCookie` accepts. Closed lists, so
// nothing else fits in it.
const COOKIE_PART = new RegExp(`^-(${EMAIL_CODE_SOURCES.join('|')})(?:-([AB]))?$`);

export const signUpSourceCookiePart = (value: SignUpSource | null): string =>
  value === null ? '' : `-${value.source}${value.arm === null ? '' : `-${value.arm}`}`;

/** Reads {@link signUpSourceCookiePart} back; null when there is none or it is not well formed. */
export function signUpSourceOfCookiePart(part: string | undefined): SignUpSource | null {
  const match = COOKIE_PART.exec(part ?? '');
  if (match === null) return null;
  return {
    source: match[1] as EmailCodeSource,
    arm: (match[2] as SignUpArm | undefined) ?? null,
  };
}
