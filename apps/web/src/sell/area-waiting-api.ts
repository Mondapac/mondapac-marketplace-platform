import { signUpHeaders, type SellerSignUpCall } from '../storefront/seller-sign-up-api.ts';

// The calls behind the sellers' waiting list (`sellers/area-waiting-list`, sign-up journey PR 1.4), sent
// from the storefront server with the proved client address, as the sign-up routes are. Neither the
// address, the postcode nor the link's token is ever logged.

export interface AreaWaitingInput {
  readonly email: string;
  readonly postcode: string;
  readonly consentVersion: string;
}

/** `sent`: look in the mailbox, whether or not the address was known. `open`: nothing to wait for. */
export type AreaWaitingAnswer =
  | { readonly kind: 'sent' | 'open' | 'throttled' | 'failed' }
  | { readonly kind: 'invalid'; readonly email: 'required' | 'format' };

/** What a mailed link is for, what happened to it, or that nobody can say now. */
export type AreaWaitingLinkAnswer =
  | { readonly kind: 'waiting' | 'on-list'; readonly postcode: string }
  | { readonly kind: 'gone' | 'left' | 'failed' };
export type AreaWaitingStep = 'link' | 'confirm' | 'leave';

const TIMEOUT_MS = 10_000;
const stdoutLog = (line: Record<string, string | number>) => console.log(JSON.stringify(line));

interface Read {
  readonly status: number;
  readonly body: Readonly<Record<string, unknown>> | null;
}

/** The answer, or null (logged) when there is none. */
async function post(call: SellerSignUpCall, path: string, body: object): Promise<Read | null> {
  const log = call.log ?? stdoutLog;
  const marketId = call.host.marketId;
  try {
    const response = await (call.fetch ?? fetch)(
      `${call.apiBaseUrl}/sellers/area-waiting-list${path}`,
      {
        method: 'POST',
        headers: signUpHeaders(call),
        body: JSON.stringify(body),
        cache: 'no-store',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    const parsed = (await response.json().catch(() => null)) as Read['body'];
    if (response.status !== 200) {
      log({
        msg: 'storefront.area-waiting.refused',
        status: response.status,
        code: typeof parsed?.['code'] === 'string' ? parsed['code'] : '',
        marketId,
        correlationId: response.headers.get('x-correlation-id') ?? '',
      });
    }
    return { status: response.status, body: parsed };
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'unknown';
    log({ msg: 'storefront.area-waiting.unreachable', reason, marketId });
    return null;
  }
}

export async function callAreaWaiting(
  call: SellerSignUpCall,
  input: AreaWaitingInput,
): Promise<AreaWaitingAnswer> {
  const read = await post(call, '', input);
  if (read?.status === 429) return { kind: 'throttled' };
  if (read?.status === 200) {
    if (read.body?.['answer'] === 'open') return { kind: 'open' };
    if (read.body?.['answer'] === 'accepted') return { kind: 'sent' };
  }
  if (read?.status === 400) {
    const details = read.body?.['details'] as { readonly fields?: unknown } | undefined;
    const fields = Array.isArray(details?.fields) ? details.fields : [];
    const email = (fields as { path?: unknown; code?: unknown }[]).find(
      (field) => field?.path === 'email',
    );
    if (email) return { kind: 'invalid', email: email.code === 'required' ? 'required' : 'format' };
  }
  return { kind: 'failed' };
}

export async function callAreaWaitingLink(
  call: SellerSignUpCall,
  step: AreaWaitingStep,
  token: string,
): Promise<AreaWaitingLinkAnswer> {
  const read = await post(call, `/${step}`, { token });
  if (read?.status !== 200) return { kind: 'failed' };
  if (step === 'leave') return { kind: read.body?.['left'] === true ? 'left' : 'failed' };
  const state = read.body?.['state'];
  const postcode = read.body?.['postcode'];
  if (state === 'gone') return { kind: 'gone' };
  return (state === 'waiting' || state === 'on-list') && typeof postcode === 'string'
    ? { kind: state, postcode }
    : { kind: 'failed' };
}
