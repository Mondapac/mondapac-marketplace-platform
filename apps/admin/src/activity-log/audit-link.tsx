import { useTranslations } from 'next-intl';
import { ACTIVITY_PATH, isUuid, VIEW_PERMISSION } from './page.ts';

// The links from other pages to Audit Logs › Activity. Each page shows them only to a role that may
// open that page; the page and the API check the key again.

export const canSeeAuditLog = (permissionKeys: readonly string[]): boolean =>
  permissionKeys.includes(VIEW_PERMISSION);

/** Everything done to one record; the page then reads all time. */
export const auditOfRecord = (id: string): string => `${ACTIVITY_PATH}?target=${id}`;
/** Everything one person did, over all time. */
export const auditOfPerson = (accountId: string): string =>
  `${ACTIVITY_PATH}?when=all&actor=${accountId}`;
/** Everything that names one seller, over all time. */
export const auditOfSeller = (sellerId: string): string =>
  `${ACTIVITY_PATH}?when=all&seller=${sellerId}`;
/** One record of the log, opened beside the list. */
export const auditEntry = (entryId: string): string => `${ACTIVITY_PATH}?entry=${entryId}`;

/** A small link to the history of one record on a page; nothing for an id the log cannot hold. */
export function AuditRecordLink({ id, of }: { readonly id: string; readonly of: string }) {
  const t = useTranslations('activity-log.link');
  if (!isUuid(id)) return null;
  return (
    <a
      href={auditOfRecord(id)}
      aria-label={t('of', { name: of })}
      className="inline-block py-1 text-sm font-medium text-link hover:underline focus-visible:outline-2 focus-visible:outline-focus"
    >
      {t('open')}
    </a>
  );
}
