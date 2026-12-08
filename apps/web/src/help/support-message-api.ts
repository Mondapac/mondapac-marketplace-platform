import type { SellerSignUpCall } from '../storefront/seller-sign-up-api.ts';
import { signUpHeaders } from '../storefront/seller-sign-up-api.ts';
import type { ContactInput } from './contact-rules.ts';

// The call behind the contact form: notifications `POST notifications/support-messages`, sent
// from the storefront server with the proved client address, as the sign-up routes are. The
// answer names only what the form can say; nothing typed is logged.

export type SupportMessageAnswer =
  | { readonly kind: 'sent' }
  | {
      readonly kind: 'invalid';
      readonly fields: Readonly<Record<string, 'required' | 'format' | 'length'>>;
    }
  | { readonly kind: 'throttled' }
  | { readonly kind: 'failed' };

const TIMEOUT_MS = 10_000;
const FIELD_CODES = new Set(['required', 'format', 'length']);

const stdoutLog = (line: Record<string, string | number>) => console.log(JSON.stringify(line));

export async function callSupportMessage(
  call: SellerSignUpCall,
  input: ContactInput,
): Promise<SupportMessageAnswer> {
  const log = call.log ?? stdoutLog;
  const send = call.fetch ?? fetch;
  try {
    const response = await send(`${call.apiBaseUrl}/notifications/support-messages`, {
      method: 'POST',
      headers: signUpHeaders(call),
      body: JSON.stringify(input),
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 202) return { kind: 'sent' };
    const body = (await response.json().catch(() => null)) as {
      code?: unknown;
      details?: { fields?: unknown };
    } | null;
    if (response.status === 429) return { kind: 'throttled' };
    if (response.status === 400 && body?.code === 'validation.failed') {
      const fields: Record<string, 'required' | 'format' | 'length'> = {};
      for (const entry of Array.isArray(body.details?.fields) ? body.details.fields : []) {
        const { path, code } = (entry ?? {}) as { path?: unknown; code?: unknown };
        if (typeof path !== 'string' || typeof code !== 'string') continue;
        fields[path] = FIELD_CODES.has(code)
          ? (code as 'required' | 'format' | 'length')
          : 'format';
      }
      if (Object.keys(fields).length > 0) return { kind: 'invalid', fields };
    }
    log({
      msg: 'storefront.support-message.failed',
      status: response.status,
      code: typeof body?.code === 'string' ? body.code : '',
      marketId: call.host.marketId,
      correlationId: response.headers.get('x-correlation-id') ?? '',
    });
    return { kind: 'failed' };
  } catch (error) {
    log({
      msg: 'storefront.support-message.unreachable',
      reason: error instanceof Error ? error.name : 'unknown',
      marketId: call.host.marketId,
    });
    return { kind: 'failed' };
  }
}
