// Browser-side calls to this panel's own relay (ADR-0034 decision 5: same origin only).

export interface ApiFailure {
  readonly status: number;
  readonly code: string;
  readonly details?: {
    readonly rule?: string;
    readonly retryAfterSeconds?: number;
    /** `notifications.mail-text-limit`: the instant the next publish is possible. */
    readonly retryAt?: string;
    /** The action a guarded route asks a fresh two-step code for (`second-factor.required`). */
    readonly actionKey?: string;
    /** The record that code has to be for, when the server names it itself. */
    readonly subject?: string;
    readonly fields?: readonly { readonly path: string; readonly code: string }[];
    /** `storefront.page-showcase-refused`: the showcase that stopped a page publish with it. */
    readonly showcase?: {
      readonly id: string;
      readonly name: string | null;
      readonly code: string;
    };
    /** `review.checklist-incomplete`, `offer.checklist-incomplete`: the items left unticked. */
    readonly missing?: readonly string[];
    /** `system-requests.already-pending`: the number of the proposal that waits (SR-n). */
    readonly pendingNumber?: number;
    /** `loyalty.correction-waiting`: the number of the request that waits (SR-n). */
    readonly number?: number;
    /** `revision.not-ready`: what the draft still lacks. */
    readonly issues?: readonly {
      readonly path: string;
      readonly code: string;
      /** `type.revision-invalid`: the position in the list that was sent, from 0, and the language. */
      readonly requirement?: number;
      readonly check?: number;
      readonly locale?: string;
    }[];
    /** `batch.too-large`: the cap of one request and how many products the request named. */
    readonly max?: number;
    /** `brand.alias-taken`: the name or spelling another brand has. */
    readonly alias?: string;
    /** `brand-merge.later-merge-first`: the merge to undo first, and the brand it went into. */
    readonly later?: { readonly mergeId: string; readonly brandId: string };
    readonly total?: number;
    /** `commission-payouts.seller-changes-pending`: the first of the `total` sellers in the way. */
    readonly sellers?: readonly { readonly id: string; readonly name: string | null }[];
    /** `commission-payouts.category-change-pending`: the category whose waiting change is in the way. */
    readonly category?: { readonly id: string; readonly path: string };
    /** `memberships.grant-limit`: the members one admin may give a plan in a day, and today's. */
    readonly limit?: number;
    readonly used?: number;
    /** `retire.count-changed`: the Offers on the products now, to confirm again. */
    readonly currentCount?: number;
    /** The platform import's file refusals: the column keys, the row count and the limits. */
    readonly columns?: readonly string[];
    readonly rows?: number;
    /** A courier invoice's refused rows: how many (`rows` then names the first of them). */
    readonly rowCount?: number;
    /** `payments.reminder.not-needed`: why no reminder goes out. */
    readonly reason?: string;
    readonly maxBytes?: number;
    readonly detected?: string;
    /** `system-requests.changed-since`: the later request that changed the value again. */
    readonly newerRequestId?: string | null;
    /** `category.referenced-by-policy`: the certificate types whose rules use the category. */
    readonly typeCodes?: readonly string[];
    /** `translations.rejected`: what the automatic checks found (codes and names, never the text). */
    readonly problems?: readonly { readonly code: string; readonly detail?: string }[];
    /** `ordering.carrier-try-open`: the courier that never answered, and when it was asked. */
    readonly openTry?: { readonly fleet: string; readonly askedAt: string };
    /** `memberships.plan-conflicts`: why the plans of a program cannot go live as they are. */
    readonly conflicts?: readonly {
      readonly code: string;
      readonly blocking: boolean;
      readonly planId: string | null;
      readonly otherPlanId?: string;
      readonly path?: string;
    }[];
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
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  csrfToken?: string,
  /** Aborts the request (a Stop button); the answer is then a `network` failure to ignore. */
  signal?: AbortSignal,
  /** A poll of a hidden tab: the server does not take it for the person's activity. */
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
