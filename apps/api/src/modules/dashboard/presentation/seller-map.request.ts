import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { normalisePostcode } from '../../../platform/market-config/postcode-entry';
import { parsePeriodQuery, type PeriodId } from '../../reporting';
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

/** The closed body of `seller-map/postcode`. A refusal names the field, never what was typed. */
export function parsePostcodeRequest(body: unknown): Result<OpenMapPostcodeInput, Refused> {
  if (!isRecord(body)) return err([{ path: 'body', code: 'type' }]);
  const { period, activityId, problems } = parseShared(body, ['postcode', 'page']);
  const typed = body['postcode'];
  const postcode =
    typeof typed === 'string' && typed.length <= TYPED_POSTCODE_MAX ? normalisePostcode(typed) : '';
  if (typed === undefined) problems.push({ path: 'postcode', code: 'required' });
  else if (!/^[A-Z0-9]{1,10}$/u.test(postcode)) problems.push({ path: 'postcode', code: 'format' });
  const page = body['page'] ?? 1;
  if (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > MAX_PAGE) {
    problems.push({ path: 'page', code: 'range' });
  }
  if (problems.length > 0) return err(problems);
  return ok({ period, activityId, postcode, page: page as number });
}
