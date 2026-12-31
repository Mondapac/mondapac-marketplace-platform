import { savedListPayloadParser, type ListDefinition } from '../../lists';
import {
  SECURITY_AUDIT_INTEGRITY_SAVED_FILTER_SHARE,
  SECURITY_AUDIT_INTEGRITY_VIEW,
} from '../contracts/permissions';
import {
  AUDIT_CHECK_COPIES,
  AUDIT_CHECK_KINDS,
  AUDIT_CHECK_RESULTS,
  AUDIT_CHECK_SORTS,
  AUDIT_CHECK_STARTED_BY,
  AUDIT_CHECK_VIEWS,
  AUDIT_FINDING_SEVERITIES,
} from '../domain/audit-check-list';
import { AUDIT_FINDING_TYPES } from '../../../platform/audit/audit-finding-policy';
import { isWhen } from './audit-log-saved-filter-list';

// The saved filters of the list of checks (CLAUDE.md rule 14), through the generic routes of `lists`.
// Closed codes and days only: never what was typed in the search box.

const oneOf = (values: readonly string[]) => (value: string) => values.includes(value);

const FILTERS: Readonly<Record<string, (value: string) => boolean>> = {
  when: isWhen,
  kind: oneOf(AUDIT_CHECK_KINDS),
  result: oneOf(AUDIT_CHECK_RESULTS),
  copy: oneOf(AUDIT_CHECK_COPIES),
  finding: oneOf(AUDIT_FINDING_TYPES),
  severity: oneOf(AUDIT_FINDING_SEVERITIES),
  startedBy: oneOf(AUDIT_CHECK_STARTED_BY),
};

export const SECURITY_AUDIT_CHECK_LISTS: readonly ListDefinition[] = [
  {
    listKey: 'admin.security.audit-integrity',
    population: 'admin',
    viewKey: SECURITY_AUDIT_INTEGRITY_VIEW.key,
    shareKey: SECURITY_AUDIT_INTEGRITY_SAVED_FILTER_SHARE.key,
    parsePayload: savedListPayloadParser({
      views: AUDIT_CHECK_VIEWS,
      filterKeys: Object.keys(FILTERS),
      sorts: AUDIT_CHECK_SORTS,
      read(query) {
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
