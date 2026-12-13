// Browser-side calls to the portal's own relay (ADR-0034 decision 5: same origin only).

export interface ApiFailure {
  readonly status: number;
  readonly code: string;
  readonly details?: {
    readonly retryAfterSeconds?: number;
    readonly fields?: readonly { readonly path: string; readonly code: string }[];
  };
}

export type ApiResult<T> =
  | { readonly ok: true; readonly status: number; readonly body: T }
  | { readonly ok: false; readonly failure: ApiFailure };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A wait is believed only as a whole number of seconds from 1 to 86400. */
function validWait(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 86400;
}

export async function callApi<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  csrfToken?: string,
  /** Aborts the request (a Stop button); the answer is then a `network` failure to ignore. */
  signal?: AbortSignal,
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers: {
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(csrfToken === undefined ? {} : { 'x-csrf-token': csrfToken }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      credentials: 'same-origin',
      cache: 'no-store',
      ...(signal === undefined ? {} : { signal }),
    });
  } catch {
    return { ok: false, failure: { status: 0, code: 'network' } };
  }
  const parsed: unknown = await response.json().catch((): unknown => null);
  if (response.ok) return { ok: true, status: response.status, body: parsed as T };
  const failure = parsed as Partial<ApiFailure> | null;
  // A 429 carries its wait in the body or the Retry-After header. Only a whole number of seconds
  // from 1 to 86400 is believed; anything else is dropped and the caller's default applies.
  const bodyDetails: Record<string, unknown> | undefined = isPlainObject(failure?.details)
    ? { ...failure.details }
    : undefined;
  if (bodyDetails !== undefined && !validWait(bodyDetails.retryAfterSeconds)) {
    delete bodyDetails.retryAfterSeconds;
  }
  let details = bodyDetails;
  if (response.status === 429 && details?.retryAfterSeconds === undefined) {
    const raw = response.headers?.get('retry-after') ?? '';
    const header = /^\d{1,6}$/.test(raw.trim()) ? Number(raw.trim()) : Number.NaN;
    if (validWait(header)) details = { ...details, retryAfterSeconds: header };
  }
  return {
    ok: false,
    failure: {
      status: response.status,
      code: typeof failure?.code === 'string' ? failure.code : 'unknown',
      ...(details === undefined ? {} : { details: details }),
    },
  };
}
