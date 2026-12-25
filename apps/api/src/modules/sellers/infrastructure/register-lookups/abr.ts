import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type {
  BusinessEntityKind,
  BusinessRegisterLookup,
  RegisterAnswer,
  RegisterLookupRequest,
} from '../../application/ports/business-register-lookup';

export const ABR_REGISTER_ADAPTER = 'abr';

/**
 * The register's JSON lookup by identifier (https://abr.business.gov.au/json/). Fixed in code:
 * never configured, never built from input (sellers design 7.7; Hassan L7).
 */
export const ABR_LOOKUP_URL = 'https://abr.business.gov.au/json/AbnDetails.aspx';

/** The one identifier scheme this register knows. */
export const ABR_SCHEME = 'abn';

/** How long one lookup may take, the reading of the body included. */
export const ABR_TIMEOUT_MS = 5_000;

/** An answer is about 1 KiB; a longer one is not the answer asked for. */
export const ABR_MAX_BYTES = 64 * 1024;

/** The name the register wraps its JSON in. */
const CALLBACK = 'callback';

/**
 * What `Message` says of an identifier the register does not hold: the one text its Exceptions
 * page lists. "Not found" is sticky and blocks an approval, so any other text is `unavailable`
 * until it was seen with a real key.
 */
const NOT_FOUND_MESSAGE = 'No records found';

const KEY_REFUSED_MESSAGE = 'The GUID entered is not recognised as a Registered Party';

/** The register's entity type code of a person who trades under their own name. */
const INDIVIDUAL_TYPE_CODE = 'IND';

/** `fetch`, narrowed to what a lookup sends, so tests pass a fake and never reach a network. */
export type AbrFetch = (
  url: string,
  init: {
    readonly method: 'GET';
    readonly headers: Readonly<Record<string, string>>;
    readonly redirect: 'error';
    readonly signal: AbortSignal;
  },
) => Promise<Response>;

/** Why a lookup ended as `unavailable`: a closed code, the only thing about it that is logged. */
type AbrFailure =
  | 'not-configured'
  | 'unsupported-identifier'
  | 'timeout'
  | 'network'
  | 'http-status'
  | 'too-large'
  | 'malformed'
  | 'key-refused'
  | 'unknown-message'
  | 'other-identifier'
  | 'unknown-status';

type AbrReading =
  | { readonly ok: true; readonly answer: RegisterAnswer }
  | { readonly ok: false; readonly failure: AbrFailure };

const failed = (failure: AbrFailure): AbrReading => ({ ok: false, failure });

/** The body as text, or null when it is longer than the limit (reading stops there). */
async function boundedText(response: Response): Promise<string | null> {
  if (response.body === null) return '';
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > ABR_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** The object inside `callback(...)`: exact prefix and suffix, then `JSON.parse`, never evaluated. */
function unwrapped(text: string): Readonly<Record<string, unknown>> | null {
  const body = text.trim();
  const prefix = `${CALLBACK}(`;
  if (!body.startsWith(prefix) || !body.endsWith(')')) return null;
  try {
    const parsed: unknown = JSON.parse(body.slice(prefix.length, -1));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Text the register may leave out: null when absent or empty, undefined when it is not text. */
function optionalText(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? null : text;
}

/** The register writes a person as "SURNAME, GIVEN NAMES"; people write it the other way round. */
function personName(name: string): string {
  const parts = name.split(',').map((part) => part.trim());
  return parts.length === 2 && parts[0] !== '' && parts[1] !== ''
    ? `${parts[1]} ${parts[0]}`
    : name;
}

/** The day the register's indirect tax began: an earlier date is a placeholder, not a fact. */
const TAX_BEGAN = Temporal.PlainDate.from('2000-07-01');

function isTaxDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  try {
    const date = Temporal.PlainDate.from(text, { overflow: 'reject' });
    return Temporal.PlainDate.compare(date, TAX_BEGAN) >= 0;
  } catch {
    return false;
  }
}

/** The fields an `Active` answer always has, empty or null when the register does not tell them. */
const ACTIVE_FIELDS = ['EntityName', 'EntityTypeCode', 'AddressPostcode', 'Gst'] as const;

/** Reads one answer. Anything that is not certain is a failure, never a guess (AC 32). */
export function readAbrAnswer(text: string, identifier: string): AbrReading {
  const record = unwrapped(text);
  if (record === null) return failed('malformed');

  const message = optionalText(record['Message']);
  if (message === undefined) return failed('malformed');
  if (message !== null) {
    if (message === KEY_REFUSED_MESSAGE) return failed('key-refused');
    if (message !== NOT_FOUND_MESSAGE) return failed('unknown-message');
    // An answer that says "not found" and still carries a record contradicts itself.
    return record['Abn'] === '' && record['AbnStatus'] === ''
      ? { ok: true, answer: { outcome: 'not-found' } }
      : failed('malformed');
  }

  // A replaced or re-issued identifier may be answered with another business number: that says
  // nothing certain about the one asked for, so a reviewer checks it.
  if (typeof record['Abn'] !== 'string') return failed('malformed');
  if (record['Abn'].replace(/\s/g, '') !== identifier) return failed('other-identifier');

  if (record['AbnStatus'] === 'Cancelled') return { ok: true, answer: { outcome: 'cancelled' } };
  if (record['AbnStatus'] !== 'Active') return failed('unknown-status');

  if (!ACTIVE_FIELDS.every((field) => Object.hasOwn(record, field))) return failed('malformed');
  const name = optionalText(record['EntityName']);
  const typeCode = optionalText(record['EntityTypeCode']);
  const postcode = optionalText(record['AddressPostcode']);
  const taxFrom = optionalText(record['Gst']);
  if (
    name === undefined ||
    typeCode === undefined ||
    postcode === undefined ||
    taxFrom === undefined ||
    (taxFrom !== null && !isTaxDate(taxFrom))
  ) {
    return failed('malformed');
  }
  // A suppressed record has no name, type or address: those stay "not told", never a mismatch.
  const suppressed = name === null && typeCode === null;
  let entityKind: BusinessEntityKind | null = null;
  if (typeCode !== null) {
    entityKind = typeCode === INDIVIDUAL_TYPE_CODE ? 'individual' : 'organisation';
  }
  return {
    ok: true,
    answer: {
      outcome: 'active',
      values: {
        businessName: name !== null && entityKind === 'individual' ? personName(name) : name,
        // The date is given only while the registration stands.
        registeredForIndirectTax: taxFrom === null && suppressed ? null : taxFrom !== null,
        postcode,
        entityKind,
        indirectTaxRegisteredFrom: taxFrom,
      },
    },
  };
}

/**
 * The Australian Business Register's lookup by ABN (sellers design 7.7, slice 4b). One GET to one
 * fixed https host: no redirect, 5 s, 64 KiB, no retry; the checked identifier is the only
 * variable besides the Market's access key. The JSON service documents the key in the query only, so the
 * URL is never logged and never reaches an error: a failure is one of the closed codes above.
 * The quotas are the caller's (`reserveLookupQuota`). Vendor review:
 * docs/reviews/abr-abn-lookup-vendor-review.md.
 */
export class AbrRegisterLookup implements BusinessRegisterLookup {
  readonly code = ABR_REGISTER_ADAPTER;
  readonly performsLookups = true;
  readonly #logger = new Logger('AbrRegisterLookup');
  readonly #accessKeys: Readonly<Record<string, string>>;
  readonly #fetch: AbrFetch;
  readonly #timeoutMs: number;

  /** `accessKeys` holds one key per Market id. Private fields: a dump of this object has no key. */
  constructor(
    accessKeys: Readonly<Record<string, string>>,
    fetchImpl: AbrFetch = (url, init) => fetch(url, init),
    timeoutMs: number = ABR_TIMEOUT_MS,
  ) {
    this.#accessKeys = accessKeys;
    this.#fetch = fetchImpl;
    this.#timeoutMs = timeoutMs;
  }

  async lookup(request: RegisterLookupRequest): Promise<RegisterAnswer> {
    const reading = await this.#ask(request);
    if (reading.ok) return reading.answer;
    const line = {
      msg: 'sellers.register-lookup.abr-unavailable',
      failure: reading.failure,
      marketId: request.market.marketId,
    };
    // A refused key fails every lookup until an operator replaces it.
    if (reading.failure === 'key-refused') this.#logger.error(line);
    else this.#logger.warn(line);
    return { outcome: 'unavailable' };
  }

  async #ask(request: RegisterLookupRequest): Promise<AbrReading> {
    const { marketId } = request.market;
    const key = Object.hasOwn(this.#accessKeys, marketId) ? this.#accessKeys[marketId] : undefined;
    if (key === undefined) return failed('not-configured');
    if (request.scheme !== ABR_SCHEME || !/^\d{11}$/.test(request.identifier)) {
      return failed('unsupported-identifier');
    }
    const query = new URLSearchParams({
      abn: request.identifier,
      callback: CALLBACK,
      guid: key,
    });
    const signal = AbortSignal.timeout(this.#timeoutMs);
    try {
      const response = await this.#fetch(`${ABR_LOOKUP_URL}?${query.toString()}`, {
        method: 'GET',
        headers: { accept: 'application/json, text/javascript' },
        redirect: 'error',
        signal,
      });
      if (response.status !== 200) {
        await response.body?.cancel();
        return failed('http-status');
      }
      const text = await boundedText(response);
      return text === null ? failed('too-large') : readAbrAnswer(text, request.identifier);
    } catch {
      // The client's error can quote the URL, which holds the key: it is dropped here.
      return failed(signal.aborted ? 'timeout' : 'network');
    }
  }
}
