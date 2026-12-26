import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { normalisePostcode } from '../../../platform/market-config/postcode-entry';
import { parsePeriodQuery, type PeriodId } from '../../reporting';
import { MAP_STATUSES } from '../../sellers';
import type { MapSellersInput } from '../application/use-cases/list-map-sellers.use-case';
import { MAP_SELECTIONS } from '../domain/seller-map-places';
import { NOT_SELLING_REASONS } from '../domain/seller-map-reasons';
import type { OpenMapPostcodeInput } from '../application/use-cases/open-seller-map-postcode.use-case';
import type { SellerMapTotalsInput } from '../application/use-cases/view-seller-map-totals.use-case';

export interface MapFieldRefusal {
  readonly path: string;
  readonly code: string;
}

type Refused = readonly MapFieldRefusal[];

const DEFAULT_PERIOD: PeriodId = '30d';
const REGION = /^[A-Z0-9]{1,3}$/u;
const AREA = /^[a-z0-9][a-z0-9-]{0,63}$/u;
/** A typed postcode may hold spaces and small letters, and nothing longer than this. */
const TYPED_POSTCODE_MAX = 20;
const MAX_PAGE = 1000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The fields both bodies share, and the names of those that neither knows. */
function parseShared(body: Record<string, unknown>, own: readonly string[]) {
  const { period, from, to } = body;
  const parsed = parsePeriodQuery({ period, from, to }, DEFAULT_PERIOD);
  const activityId = body['activityId'] ?? null;
  const activityOk =
    activityId === null || (typeof activityId === 'string' && parseId(activityId).ok);
  const known = ['period', 'from', 'to', 'activityId', ...own];
  const problems: MapFieldRefusal[] = [
    ...(parsed.ok ? [] : parsed.error),
    ...(activityOk ? [] : [{ path: 'activityId', code: 'format' }]),
    // Never the name of an unknown field: a caller could send a postcode as one.
    ...(Object.keys(body).every((key) => known.includes(key))
      ? []
      : [{ path: 'body', code: 'unknown-field' }]),
  ];
  return {
    period: parsed.ok ? parsed.value : DEFAULT_PERIOD,
    activityId: activityOk ? activityId : null,
    problems,
  };
}

const codeOrNull = (value: unknown, pattern: RegExp): string | null | undefined =>
  value === undefined || value === null
    ? null
    : typeof value === 'string' && pattern.test(value)
      ? value
      : undefined;

/** The closed body of `seller-map/totals`. */
export function parseTotalsRequest(body: unknown): Result<SellerMapTotalsInput, Refused> {
  if (!isRecord(body)) return err([{ path: 'body', code: 'type' }]);
  const { period, activityId, problems } = parseShared(body, ['region', 'area']);
  const region = codeOrNull(body['region'], REGION);
  const area = codeOrNull(body['area'], AREA);
  if (region === undefined) problems.push({ path: 'region', code: 'format' });
  if (area === undefined) problems.push({ path: 'area', code: 'format' });
  if (problems.length > 0 || region === undefined || area === undefined) return err(problems);
  return ok({ period, activityId, scope: { region, area } });
}

/** One of `values`, null when absent, undefined when it is anything else. */
const oneOrNull = <T extends string>(value: unknown, values: readonly T[]): T | null | undefined =>
  value === undefined || value === null ? null : values.find((known) => known === value);

const postcodeOf = (typed: unknown): string | undefined => {
  const postcode =
    typeof typed === 'string' && typed.length <= TYPED_POSTCODE_MAX ? normalisePostcode(typed) : '';
  return /^[A-Z0-9]{1,10}$/u.test(postcode) ? postcode : undefined;
};

const MAP_FIELDS = ['status', 'reason', 'region', 'selection', 'postcode', 'period', 'from', 'to'];

/**
 * The body of `seller-map/sellers/list` and `.../export`: `map` is closed and checked here; the rest is
 * the body of the Sellers list, which `sellers` checks. Its `areaCode` is taken out, because on the
 * map an area is the one of the seller's postcode.
 */
export function parseMapSellersRequest(body: unknown): Result<MapSellersInput, Refused> {
  if (!isRecord(body)) return err([{ path: 'body', code: 'type' }]);
  const { map, areaCode, ...list } = body;
  if (!isRecord(map)) return err([{ path: 'map', code: map === undefined ? 'required' : 'type' }]);
  const problems: MapFieldRefusal[] = [];
  const format = <T>(path: string, value: T | undefined): T | null => {
    if (value === undefined) problems.push({ path, code: 'format' });
    return value ?? null;
  };
  const { from, to } = map;
  const period = parsePeriodQuery({ period: map['period'], from, to }, DEFAULT_PERIOD);
  if (!period.ok) problems.push(...period.error);
  const typed = map['postcode'] ?? null;
  const filter = {
    status: format('status', oneOrNull(map['status'], MAP_STATUSES)),
    reason: format('reason', oneOrNull(map['reason'], NOT_SELLING_REASONS)),
    region: format('region', codeOrNull(map['region'], REGION)),
    area: format('areaCode', codeOrNull(areaCode, AREA)),
    selection: format('selection', oneOrNull(map['selection'], MAP_SELECTIONS)),
    postcode: typed === null ? null : format('postcode', postcodeOf(typed)),
  };
  if (filter.reason !== null && filter.status !== 'not-selling') {
    problems.push({ path: 'reason', code: 'needs-status' });
  }
  // Never the name of an unknown field: a caller could send a postcode as one.
  if (!Object.keys(map).every((key) => MAP_FIELDS.includes(key))) {
    problems.push({ path: 'map', code: 'unknown-field' });
  }
  if (problems.length > 0 || !period.ok) return err(problems);
  return ok({ filter, period: period.value, list });
}

/** The closed body of `seller-map/postcode`. A refusal names the field, never what was typed. */
export function parsePostcodeRequest(body: unknown): Result<OpenMapPostcodeInput, Refused> {
  if (!isRecord(body)) return err([{ path: 'body', code: 'type' }]);
  const { period, activityId, problems } = parseShared(body, ['postcode', 'sellerId', 'page']);
  const { postcode: typed, sellerId } = body;
  const postcode = postcodeOf(typed);
  const seller = typeof sellerId === 'string' && parseId(sellerId).ok ? sellerId : undefined;
  if (sellerId !== undefined) {
    if (typed !== undefined) problems.push({ path: 'sellerId', code: 'one-of' });
    else if (seller === undefined) problems.push({ path: 'sellerId', code: 'format' });
  } else if (typed === undefined) problems.push({ path: 'postcode', code: 'required' });
  else if (postcode === undefined) problems.push({ path: 'postcode', code: 'format' });
  const page = body['page'] ?? 1;
  if (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > MAX_PAGE) {
    problems.push({ path: 'page', code: 'range' });
  }
  const at =
    seller !== undefined ? { sellerId: seller } : postcode !== undefined ? { postcode } : null;
  if (problems.length > 0 || at === null) return err(problems);
  return ok({ period, activityId, at, page: page as number });
}
