'use client';

import { Badge, SearchField, SEARCH_THRESHOLD } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useId, useState, type Ref } from 'react';
import { availableTypes, fixedRowsOf, isLimited } from './type-conditions.ts';
import {
  certificateRequirementsPath,
  lacksIssuer,
  typeName,
  type CertificateActivities,
  type CertificateSummary,
  type CertificateTypeOption,
} from './types.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';

/**
 * "Available to you" (certificate structure design, sample 5): the types this seller can apply
 * for, each with one line of what it needs and the way to its requirements. A type for another
 * business activity, or with an open certificate, is not listed. A type without an approved issuer
 * is, last, and says so. The search appears once there are enough types to need it.
 */
export function AvailableCertificates({
  types,
  blocking,
  activities,
  headingRef,
  emptyId,
}: {
  readonly types: readonly CertificateTypeOption[];
  /** The open certificate of each type that has one (type code to the certificate). */
  readonly blocking: ReadonlyMap<string, CertificateSummary>;
  readonly activities: CertificateActivities;
  /** "Add a certificate" moves the focus here. */
  readonly headingRef: Ref<HTMLHeadingElement>;
  /** The id of the line that says no type is open: the reason of the page's Add button. */
  readonly emptyId: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const format = usePanelFormat();
  const headingId = useId();
  const [search, setSearch] = useState('');
  const nameOf = (type: CertificateTypeOption) => typeName(type.names, type.code, locale);
  const open = availableTypes(types, blocking);
  const ordered = [...open.filter((type) => !lacksIssuer(type)), ...open.filter(lacksIssuer)];
  const searchable = ordered.length >= SEARCH_THRESHOLD;
  const wanted = searchable ? search.trim().toLocaleLowerCase(locale) : '';
  const shown =
    wanted === ''
      ? ordered
      : ordered.filter((type) => nameOf(type).toLocaleLowerCase(locale).includes(wanted));
  const limited = types.some(isLimited);

  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface"
    >
      <header className="flex flex-col gap-3 border-b border-line-row px-4 py-4">
        <div>
          <h2
            id={headingId}
            ref={headingRef}
            tabIndex={-1}
            className="scroll-mt-24 rounded-sm text-base font-semibold text-fg"
          >
            {t('certification.available.title')}
          </h2>
          {limited && activities.held.length > 0 ? (
            <p className="mt-0.5 text-sm text-fg-muted wrap-anywhere">
              {t('certification.available.based-on', {
                activities: format.list(activities.held, { type: 'conjunction' }),
              })}
            </p>
          ) : null}
        </div>
        {searchable ? (
          <>
            <SearchField
              label={t('certification.available.search')}
              placeholder={t('certification.available.search')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="w-full sm:max-w-sm"
            />
            <p role="status" className="sr-only">
              {wanted === '' ? '' : t('certification.available.count', { count: shown.length })}
            </p>
          </>
        ) : null}
      </header>
      {shown.length === 0 ? (
        <p
          id={types.length === 0 ? emptyId : undefined}
          className="px-4 py-6 text-sm text-fg-muted"
        >
          {types.length === 0
            ? t('certification.add.none')
            : wanted !== ''
              ? t('certification.available.no-match')
              : limited
                ? t('certification.available.nothing-activity')
                : t('certification.available.nothing')}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line-row">
          {shown.map((type) => (
            <li
              key={type.code}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-4"
            >
              <div className="min-w-0 flex-1 basis-64">
                <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-fg">
                  <span className="min-w-0 wrap-anywhere">{nameOf(type)}</span>
                  {lacksIssuer(type) ? (
                    <Badge tone="attention">{t('certification.available.no-issuer')}</Badge>
                  ) : null}
                </h3>
                <p className="mt-0.5 text-sm text-fg-muted">
                  {needsLine(t, type)}
                  {(type.requirements ?? []).length === 0 ? null : (
                    <>
                      {' '}
                      {t('certification.available.more', {
                        count: (type.requirements ?? []).length,
                      })}
                    </>
                  )}
                </p>
              </div>
              <Link
                href={certificateRequirementsPath(type.code)}
                aria-label={t('certification.available.see-named', { type: nameOf(type) })}
                className="inline-flex h-(--mp-size-control-sm) items-center whitespace-nowrap rounded-md border border-line-control bg-surface px-3 text-sm font-medium text-fg hover:bg-muted"
              >
                {t('certification.available.see')}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What the type asks for: the same rows as its requirements page, so the two never disagree. */
function needsLine(
  t: (key: string, values?: Record<string, string>) => string,
  type: CertificateTypeOption,
): string {
  if (type.verificationMode === 'SELF_DECLARATION') return t('certification.add.needs-self');
  const rows = fixedRowsOf(type);
  return t('certification.add.needs', {
    issuer: rows.includes('issuer') ? 'yes' : 'no',
    dates: rows.includes('issue-date') ? 'both' : rows.includes('expiry') ? 'expiry' : 'none',
    document: rows.includes('document') ? 'yes' : 'no',
  });
}
