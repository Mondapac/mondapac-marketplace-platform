// The storefront BFF's call that starts a seller sign-up: `POST identity/seller/sign-up/code`
// (ADR-0071 decision 6). The API takes it from the storefront only when the request is same-origin from the Market's storefront origin and its
// client address is proved under a storefront key (ADR-0037), so this side sends exactly that
// (a local run without a key: see `localPanelOrigin`).
// Answers are mapped to invalid, throttled, closed or failed only; no API text reaches the page, and
// nothing personal is logged (Hassan, PR #442).
import 'server-only';
import {
  CLIENT_ADDRESS_HEADER,
  MissingClientAddressError,
  signForRequest,
  type ClientAddressKey,
} from '@mondapac/panel-server';
import type { StorefrontHost } from './config.ts';
import type { SellerSignUpAnswer, SellerSignUpField, SellerSignUpFieldError } from './types.ts';

export interface SellerSignUpCall {
  readonly apiBaseUrl: string;
  /** Null only on a `*.localhost` host, where every app runs without keys (README.md). */
  readonly clientAddressKey: ClientAddressKey | null;
  readonly host: StorefrontHost;
  /**
   * Without a key only: the local seller panel's origin, sent in place of the storefront's. The
   * API takes a seller sign-up from the storefront only under a storefront key, but from the
   * panel's own form without one, so locally this server sends what that form sends.
   */
  readonly localPanelOrigin?: string;
  /** The incoming request's headers; only `x-mp-client-address` (set by server.mjs) is read. */
  readonly incoming: { get(name: string): string | null };
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly log?: (line: Record<string, string | number>) => void;
}

const TIMEOUT_MS = 10_000;
const RETRY_DEFAULT_SECONDS = 60;
const RETRY_MAX_SECONDS = 3600;

const stdoutLog = (line: Record<string, string | number>): void =>
  console.log(JSON.stringify(line));

/**
 * The headers the API's storefront allowance checks, plus the Market and the signed address. A
 * local run without a key sends no address, as every other read and relay of this site.
 */
export function signUpHeaders(call: SellerSignUpCall): Headers {
  const now = call.now ?? Date.now;
  const headers = new Headers({
    accept: 'application/json',
    'content-type': 'application/json',
    origin:
      call.clientAddressKey === null
        ? (call.localPanelOrigin ?? call.host.origin)
        : call.host.origin,
    'sec-fetch-site': 'same-origin',
    'x-market-id': call.host.marketId,
  });
  if (call.clientAddressKey !== null) {
    headers.set(
      CLIENT_ADDRESS_HEADER,
      signForRequest({
        key: call.clientAddressKey,
        marketId: call.host.marketId,
        headers: call.incoming,
        nowSeconds: Math.floor(now() / 1000),
      }),
    );
  }
  return headers;
}

/** The Market's sign-up switch and business number (`GET identity/seller/sign-up`). */
export interface SellerSignUpRules {
  readonly open: boolean;
  readonly businessIdentifier: string | null;
}

/** The switch in an API answer, or null when it is not one: then sign-up counts as closed. */
export function signUpRulesOf(body: unknown): SellerSignUpRules | null {
  if (typeof body !== 'object' || body === null) return null;
  const { open, businessIdentifierScheme } = body as Record<string, unknown>;
  if (typeof open !== 'boolean') return null;
  return {
    open,
    businessIdentifier:
      typeof businessIdentifierScheme === 'string' ? businessIdentifierScheme : null,
  };
}

interface ApiAnswer {
  readonly reference?: unknown;
  readonly code?: unknown;
  readonly details?: {
    readonly fields?: unknown;
    readonly retryAfterSeconds?: unknown;
  };
}

const NAME_CODES: Readonly<Record<string, SellerSignUpFieldError>> = {
  required: 'required',
  length: 'name-length',
  characters: 'name-characters',
};
const EMAIL_CODES: Readonly<Record<string, SellerSignUpFieldError>> = {
  required: 'required',
  format: 'email-format',
};
/** `validation.failed` fields mapped to the form's own; null when any is not the form's. */
function fieldErrors(fields: unknown): SellerSignUpResult | null {
  if (!Array.isArray(fields) || fields.length === 0) return null;
  const mapped: Partial<Record<SellerSignUpField, SellerSignUpFieldError>> = {};
  for (const field of fields as Array<{ path?: unknown; code?: unknown }>) {
    const code = typeof field?.code === 'string' ? field.code : '';
    const error =
      field?.path === 'displayName'
        ? NAME_CODES[code]
        : field?.path === 'email'
          ? EMAIL_CODES[code]
          : undefined;
    if (error === undefined) return null;
    const key: SellerSignUpField = field.path === 'displayName' ? 'name' : 'email';
    mapped[key] ??= error;
  }
  return { kind: 'invalid', fields: mapped };
}

function retryAfter(body: ApiAnswer | null, header: string | null): number {
  const raw = body?.details?.retryAfterSeconds ?? Number(header);
  const seconds = typeof raw === 'number' && Number.isFinite(raw) ? Math.ceil(raw) : NaN;
  if (!(seconds > 0)) return RETRY_DEFAULT_SECONDS;
  return Math.min(seconds, RETRY_MAX_SECONDS);
}

/** The one-time reference of a started sign-up, as identity writes it (`sr1_` and base64url). */
const REFERENCE = /^sr1_[A-Za-z0-9_-]{1,512}$/;

/** The API's answer for the page; `accepted` still carries the bare reference. */
export type SellerSignUpResult =
  | Exclude<SellerSignUpAnswer, { readonly kind: 'accepted' }>
  | { readonly kind: 'accepted'; readonly reference: string };

/**
 * Maps an API answer. 202 with a reference is accepted (the same for every address, AC 21); 429
 * throttled; a 400 the form can show is invalid; `seller-sign-up.closed` is closed; everything else,
 * `request.busy`, `request.csrf` and `access.unavailable` included, is failed.
 */
export function mapSignUpAnswer(
  status: number,
  body: ApiAnswer | null,
  retryAfterHeader: string | null,
): SellerSignUpResult {
  if (status === 202)
    return typeof body?.reference === 'string' && REFERENCE.test(body.reference)
      ? { kind: 'accepted', reference: body.reference }
      : { kind: 'failed' };
  if (status === 429)
    return { kind: 'throttled', retryAfterSeconds: retryAfter(body, retryAfterHeader) };
  if (status === 403 && body?.code === 'seller-sign-up.closed') return { kind: 'closed' };
  if (status === 400 && body?.code === 'validation.failed')
    return fieldErrors(body.details?.fields) ?? { kind: 'failed' };
  return { kind: 'failed' };
}

/** Sends one call and maps its answer; a network error, a timeout or a missing address is failed. */
export async function callSellerSignUp(
  call: SellerSignUpCall,
  body: Readonly<Record<string, string>>,
): Promise<SellerSignUpResult> {
  const log = call.log ?? stdoutLog;
  const send = call.fetch ?? fetch;
  try {
    const response = await send(`${call.apiBaseUrl}/identity/seller/sign-up/code`, {
      method: 'POST',
      headers: signUpHeaders(call),
      body: JSON.stringify(body),
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const parsed = (await response.json().catch(() => null)) as ApiAnswer | null;
    const answer = mapSignUpAnswer(response.status, parsed, response.headers.get('retry-after'));
    if (answer.kind === 'failed') {
      log({
        msg: 'storefront.seller-sign-up.failed',
        status: response.status,
        code: typeof parsed?.code === 'string' ? parsed.code : '',
        marketId: call.host.marketId,
        correlationId: response.headers.get('x-correlation-id') ?? '',
      });
    }
    return answer;
  } catch (error) {
    log({
      msg: 'storefront.seller-sign-up.unreachable',
      // A missing address means the request did not come through server.mjs; with a key, never sent unsigned.
      reason:
        error instanceof MissingClientAddressError
          ? 'client-address-missing'
          : error instanceof Error
            ? error.name
            : 'unknown',
      marketId: call.host.marketId,
    });
    return { kind: 'failed' };
  }
}
