import { Temporal } from '@mondapac/shared-kernel';
import { savedListPayloadParser, type ListDefinition } from '../../lists';
import {
  SECURITY_AUDIT_LOG_SAVED_FILTER_SHARE,
  SECURITY_AUDIT_LOG_VIEW,
} from '../contracts/permissions';
import { AUDIT_AREAS } from '../domain/audit-areas';
import { ALERT_DATE_PRESETS } from './alert-saved-filter-list';
import { AUDIT_LOG_VIEWS } from './audit-log-directory';

// The saved filters of the admin Activity list (CLAUDE.md rule 14), through the generic routes of
// `lists`. The document is closed and holds codes, ids and days only: never what was typed in the
// search box, which may be an order number or anything else a person pasted. `when` is a preset, so
// that a saved "Last 7 days" keeps meaning the last seven, or two days of the admin's own clock.

export const AUDIT_LOG_LIST_KEY = 'admin.security.audit-log';

const DAYS = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/;
const CODE = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_CODE = 120;

function isDay(text: string): boolean {
  try {
    return Temporal.PlainDate.from(text).toString() === text;
  } catch {
    return false;
  }
}

/** A preset, or two days of the admin's own clock. */
export function isWhen(value: string): boolean {
  if (ALERT_DATE_PRESETS.some((preset) => preset === value)) return true;
  const match = DAYS.exec(value);
  return match !== null && isDay(match[1]!) && isDay(match[2]!) && match[1]! <= match[2]!;
}

const isCode = (value: string): boolean => value.length <= MAX_CODE && CODE.test(value);
const isUuid = (value: string): boolean => UUID.test(value);

/** What each filter may hold. A code the audit no longer has is refused by the list, not here. */
const FILTERS: Readonly<Record<string, (value: string) => boolean>> = {
  when: isWhen,
  actor: isUuid,
  actorType: (value) => ['account', 'anonymous', 'system'].includes(value),
  area: (value) => AUDIT_AREAS.some((area) => area === value),
  module: isCode,
  action: isCode,
  seller: isUuid,
  targetType: isCode,
  target: (value) => /^[A-Za-z0-9._:-]{1,128}$/.test(value),
  request: (value) => /^[A-Za-z0-9._-]{8,128}$/.test(value),
};

export const SECURITY_AUDIT_LOG_LISTS: readonly ListDefinition[] = [
  {
    listKey: AUDIT_LOG_LIST_KEY,
    population: 'admin',
    viewKey: SECURITY_AUDIT_LOG_VIEW.key,
    shareKey: SECURITY_AUDIT_LOG_SAVED_FILTER_SHARE.key,
    parsePayload: savedListPayloadParser({
      views: AUDIT_LOG_VIEWS,
      filterKeys: Object.keys(FILTERS),
      sorts: ['occurred'],
      read(query) {
        // The search text is never saved.
        const fields = query['q'] === undefined ? [] : [{ path: 'q', code: 'unknown' }];
        const canonical: Record<string, string> = {};
        for (const [key, accepts] of Object.entries(FILTERS)) {
          const value = query[key]?.trim();
          if (value === undefined) continue;
          if (accepts(value)) canonical[key] = value;
          else fields.push({ path: key, code: 'value' });
        }
        return { fields, canonical };
      },
    }),
  },
];
