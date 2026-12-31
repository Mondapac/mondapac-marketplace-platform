// Browser-side calls to this panel's own relay (ADR-0034 decision 5: same origin only).

export interface ApiFailure {
  readonly status: number;
  readonly code: string;
  readonly details?: {
    readonly rule?: string;
    readonly retryAfterSeconds?: number;
    readonly fields?: readonly { readonly path: string; readonly code: string }[];
    /** The problems that keep a draft from being submitted (`revision.not-ready`). */
    readonly issues?: readonly { readonly path: string; readonly code: string }[];
    readonly max?: number;
    /** The least a limit asks for (`certificate.too-few-days-left`: days). */
    readonly min?: number;
    /** Which picture a refused store-profile save was about (`logo` or `banner`). */
    readonly kind?: 'logo' | 'banner';
    /** Wrong pickup codes the seller order still takes (`ordering.pickup-code-invalid`). */
    readonly attemptsLeft?: number;
    /** The guarded action of `second-factor.required` or `second-factor.enrolment-required`. */
    readonly actionKey?: string;
    /** A refused import file (catalog design 14c): the columns, the row counts and the size limit. */
    readonly columns?: readonly string[];
    readonly rows?: number;
    readonly rowNumber?: number;
    readonly maxBytes?: number;
    /** The live look-alikes of a refused brand proposal (`brand.near-duplicate`). */
    readonly brands?: readonly {
      readonly id: string;
      readonly slug: string;
      readonly name: string;
    }[];
  };
}

export type ApiResult<T> =
  | { readonly ok: true; readonly status: number; readonly body: T }
  | { readonly ok: false; readonly failure: ApiFailure };

export async function callApi<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  csrfToken?: string,
  /** Aborts the request (a Stop button); the answer is then a `network` failure to ignore. */
  signal?: AbortSignal,
  /** A read the frame makes by itself: the server does not take it for the person's activity. */
  background = false,
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers: {
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(csrfToken === undefined ? {} : { 'x-csrf-token': csrfToken }),
        ...(background ? { 'x-background-poll': '1' } : {}),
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
  return {
    ok: false,
    failure: {
      status: response.status,
      code: typeof failure?.code === 'string' ? failure.code : 'unknown',
      ...(failure?.details === undefined ? {} : { details: failure.details }),
    },
  };
}
