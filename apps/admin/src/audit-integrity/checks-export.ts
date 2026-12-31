import type { AuditExport } from '../activity-log/activity-export.tsx';
import { CHECK_VIEWS, CHECKS_ENDPOINT } from './types.ts';

/** What the list calls its views and its search; the export takes the same. */
export const CHECKS_QUERY = {
  tabs: CHECK_VIEWS,
  tabParam: 'view',
  search: { max: 40, saved: false },
} as const;
export const CHECKS_EXPORT: AuditExport = {
  target: { path: `${CHECKS_ENDPOINT}/export`, fileName: 'audit-checks' },
  ns: 'audit-integrity.export',
  list: CHECKS_QUERY,
  pageOnly: ['page', 'pageSize', 'paging'],
};
