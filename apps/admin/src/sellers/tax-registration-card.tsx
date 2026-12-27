'use client';

import {
  Badge,
  Banner,
  Button,
  CARD_TABLE,
  Icon,
  LoadError,
  toast,
  type BadgeTone,
} from '@mondapac/ui';
import { formatDate } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { dayInZone } from '../shared/format.ts';
import { partsText } from '../shared/intl.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import { TaxEvidenceDownload } from './tax-evidence.tsx';
import { TaxRegistrationDialog } from './tax-registration-dialog.tsx';
import { TaxReportNotice } from './tax-report.tsx';
import {
  lastInstantOf,
  sellerToday,
  taxProblemOf,
  type TaxSubject,
} from './tax-registration-model.ts';
import {
  BUYING_REASONS,
  taxRegistrationPath,
  type TaxAnswer,
  type TaxBuying,
  type TaxCheck,
  type TaxOpenReport,
  type TaxRegistration,
  type TaxState,
} from './tax-registration-types.ts';

const STATE_TONE: Readonly<Record<TaxState, BadgeTone>> = {
  settled: 'success',
  differs: 'attention',
  'not-checked': 'neutral',
};

/**
 * "GST" on the Business tab of a seller (tax section PR 0.5; design v7, example 8): the periods of
 * the seller's answer, where the answer stands against the business register, and what admins
 * changed. Placed orders never change with it. Mondapac does not judge whether a seller has to be
 * registered; the page only shows that two answers differ.
 */
export function TaxRegistrationCard({
  sellerId,
  view,
  canManage,
  csrfToken,
}: {
  readonly sellerId: string;
  /** Null when it could not be read. */
  readonly view: TaxRegistration | null;
  /** `sellers.tax-registration.manage`. */
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('sellers.tax');
  const router = useRouter();
  const [editing, setEditing] = useState<TaxSubject | null>(null);
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<{ readonly text: string; readonly critical: boolean } | null>(
    null,
  );
  const busy = useRef(false);
  const titleId = useId();

  async function check() {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    setNote(null);
    const answer = await callApi<{ readonly answer: string; readonly state: TaxState }>(
      'POST',
      `${taxRegistrationPath(sellerId)}/check`,
      {},
      csrfToken,
    );
    busy.current = false;
    setChecking(false);
    if (answer.ok) {
      if (answer.body.answer === 'unavailable') {
        setNote({ text: t('checked.unavailable'), critical: false });
      } else {
        toast.success(t('checked.done'));
      }
      router.refresh();
      return;
    }
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const problem = taxProblemOf(answer.failure);
    setNote({ text: t(`error.${problem.key}`), critical: true });
    if (problem.reload) router.refresh();
  }

  const answer = view?.answer ?? null;
  const approved = view?.stage === 'approved';
  const about = (kind: TaxSubject['kind'], current: TaxAnswer | null): TaxSubject => ({
    kind,
    periodId: kind === 'confirm' ? (current?.periodId ?? null) : null,
    registered: current?.registered ?? null,
    from: current?.from ?? null,
    differs: current?.state === 'differs',
  });
  /** The dialog filled in with what the seller reported; the evidence is still asked for. */
  const reported = ({ registered, effectiveFrom, status }: TaxOpenReport): TaxSubject => {
    const from = { registered, from: effectiveFrom };
    if (status === 'matched' && answer !== null) {
      return { ...about('correct', answer), periodId: answer.periodId, reported: from };
    }
    const kind =
      answer === null ? 'first' : answer.registered === registered ? 'confirm' : 'change';
    return { ...about(kind, answer), reported: from };
  };
  const report = view?.report ?? null;
  const buttons =
    view === null || !canManage || (!approved && answer === null) ? null : (
      <div className="flex flex-wrap gap-2">
        {answer?.state === 'not-checked' ? (
          <Button variant="secondary" onClick={() => setEditing(about('confirm', answer))}>
            {t('confirm')}
          </Button>
        ) : null}
        {approved && view.lookup === 'configured' ? (
          <Button variant="secondary" loading={checking} onClick={() => void check()}>
            {t('check-now')}
          </Button>
        ) : null}
        {approved ? (
          <Button
            variant="secondary"
            onClick={() => setEditing(about(answer === null ? 'first' : 'change', answer))}
          >
            {t(answer === null ? 'record' : 'change')}
          </Button>
        ) : null}
      </div>
    );

  return (
    <section
      id="gst"
      aria-labelledby={titleId}
      className="scroll-mt-4 rounded-lg border border-line bg-surface"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5">
        <h2 id={titleId} className="m-0 text-lg font-semibold text-fg">
          {t('title')}
        </h2>
        {buttons}
      </div>
      <div className="flex flex-col gap-4 p-5">
        {note === null ? null : (
          <Banner tone={note.critical ? 'critical' : 'attention'}>{note.text}</Banner>
        )}
        <Buying buying={view?.buying ?? null} />
        {view === null ? null : <InactiveNumber view={view} />}
        {report === null ? null : (
          <TaxReportNotice
            sellerId={sellerId}
            report={report}
            csrfToken={csrfToken}
            onChanged={() => router.refresh()}
            {...(canManage ? { onReview: () => setEditing(reported(report)) } : {})}
          />
        )}
        {view === null ? (
          <LoadError message={t('unavailable')} retryLabel={t('retry')} className="p-0" />
        ) : answer === null ? (
          <p className="m-0 text-fg-muted">{t(`none.${view.stage}`)}</p>
        ) : (
          <>
            <Difference
              answer={answer}
              buying={view.buying ?? null}
              {...(canManage
                ? {
                    onConfirm: () => setEditing(about('confirm', answer)),
                  }
                : {})}
            />
            <Periods
              view={view}
              answer={answer}
              {...(canManage && approved ? { onCorrect: setEditing } : {})}
            />
            {view.lookup === 'none' ? (
              <p className="m-0 text-sm text-fg-muted">{t('no-lookup')}</p>
            ) : null}
          </>
        )}
        {view === null ? null : <History view={view} />}
      </div>
      {editing === null || view === null ? null : (
        <TaxRegistrationDialog
          key={`${editing.kind}:${editing.periodId}`}
          sellerId={sellerId}
          subject={
            report?.status === 'open'
              ? {
                  ...editing,
                  reportId: report.id,
                  // A correction of an older period leaves the report open.
                  ...(editing.kind === 'correct' && editing.periodId !== answer?.periodId
                    ? {}
                    : { openReport: report.registered }),
                }
              : editing
          }
          today={sellerToday(view.zone ?? 'UTC')}
          csrfToken={csrfToken}
          onClose={() => setEditing(null)}
          onReload={() => {
            setEditing(null);
            router.refresh();
          }}
          onSaved={() => {
            setEditing(null);
            toast.success(t(editing.kind === 'confirm' ? 'confirmed' : 'saved'));
            router.refresh();
          }}
        />
      )}
    </section>
  );
}

/**
 * Whether buyers can buy, and why not. While the Market has the rule off it only says what the rule
 * would do, so nobody reads it as a closed shop.
 */
function Buying({ buying }: { readonly buying: TaxBuying | null }) {
  const t = useTranslations('sellers.tax.buying');
  if (buying === null || buying.reason === null) return null;
  const { enforced, reason } = buying;
  const known = BUYING_REASONS.includes(reason);
  const why = known ? t(`reason.${reason}`) : '';
  return enforced ? (
    <Banner tone="critical" title={t('closed')}>
      <p className="m-0">{why}</p>
      <p className="m-0">{t('meanwhile')}</p>
    </Banner>
  ) : (
    <p className="m-0 text-sm text-fg-muted">
      {t('off')} {why}
    </p>
  );
}

/**
 * The register's last answer says that the business number is unknown or cancelled. A call it did not
 * answer since says nothing, so it does not take the message away.
 */
function InactiveNumber({ view }: { readonly view: TaxRegistration }) {
  const t = useTranslations('sellers.tax.not-active');
  const last = view.checks.find((check) => check.outcome !== 'unavailable');
  if (last === undefined || last.outcome === 'active') return null;
  return (
    <Banner tone="attention" title={t('title')}>
      <p className="m-0">{t(last.outcome)}</p>
    </Banner>
  );
}

/**
 * The two answers differ and nobody has settled it: until when, and what settles it. The
 * Market says whether it closes the shop at that date or only warns (ADR-0073 decision 3.8).
 */
function Difference({
  answer,
  buying,
  onConfirm,
}: {
  readonly answer: TaxAnswer;
  readonly buying: TaxBuying | null;
  readonly onConfirm?: () => void;
}) {
  const t = useTranslations('sellers.tax');
  const instant = useInstant();
  if (answer.state !== 'differs') return null;
  const closed = buying?.enforced === true && buying.reason !== null;
  const body = (): string => {
    if (answer.holdsApproval) return t('differs.holds');
    // A shop that is closed already has no time left, whatever the deadline says.
    if (answer.deadline === null || closed)
      return t(onConfirm === undefined ? 'differs.other' : 'differs.body');
    const date = instant(answer.deadline);
    if (Date.parse(answer.deadline) <= Date.now()) {
      return t(onConfirm === undefined ? 'differs.late-other' : 'differs.late', { date });
    }
    return t(onConfirm === undefined ? 'differs.until-other' : 'differs.until', { date });
  };
  return (
    <Banner tone="attention" title={t('differs.title')}>
      <p className="m-0">{body()}</p>
      {buying === null || closed ? null : (
        <p className="mt-2 mb-0">
          {t(buying.differenceCloses === true ? 'buying.closes' : 'buying.open')}
        </p>
      )}
      {onConfirm === undefined ? null : (
        <div className="mt-3">
          <Button variant="secondary" onClick={onConfirm}>
            {t('confirm')}
          </Button>
        </div>
      )}
    </Banner>
  );
}

interface Row {
  readonly key: string;
  readonly registered: boolean;
  readonly from: string | null;
  readonly to: string;
  readonly source: string;
  readonly current: boolean;
  readonly replacedAt: string | null;
}

function Periods({
  view,
  answer,
  onCorrect,
}: {
  readonly view: TaxRegistration;
  readonly answer: TaxAnswer;
  readonly onCorrect?: (subject: TaxSubject) => void;
}) {
  const t = useTranslations('sellers.tax');
  const locale = useLocale();
  const instant = useInstant();
  const rows: readonly Row[] =
    view.stage === 'approved'
      ? view.periods.map((period) => ({
          key: period.id,
          registered: period.registered,
          from: period.from,
          to:
            // A corrected period no longer counts, so it reaches to no day.
            period.replacedAt !== null
              ? '-'
              : period.validTo === null
                ? t('now')
                : dayInZone(lastInstantOf(period), locale, period.zone),
          source: t(`source.${period.recordedBy}`, {
            date: dayInZone(period.recordedAt, locale, period.zone),
          }),
          current: period.id === answer.periodId && period.replacedAt === null,
          replacedAt: period.replacedAt,
        }))
      : [
          {
            key: answer.periodId,
            registered: answer.registered,
            from: answer.from,
            to: '-',
            source: t('source.application'),
            current: true,
            replacedAt: null,
          },
        ];
  const check = (): string =>
    answer.lastCheck === null
      ? t('check.not-checked')
      : t(`check.${answer.lastCheck.result}-at`, { date: instant(answer.lastCheck.at) });
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('periods')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            {(['status', 'from', 'to', 'source', 'last-check'] as const).map((key) => (
              <th key={key} scope="col" className="px-4 py-3 text-start font-medium">
                {t(`col.${key}`)}
              </th>
            ))}
            {onCorrect === undefined ? null : (
              <th scope="col" className={CARD_TABLE.actionsHead}>
                {t('col.actions')}
              </th>
            )}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {rows.map((row) => {
            const status = t(row.registered ? 'registered' : 'not-registered');
            const from = row.from === null ? '-' : formatDate(row.from, locale, 'UTC');
            return (
              <tr key={row.key} className={CARD_TABLE.row}>
                <td className={`${CARD_TABLE.cell} font-medium text-fg`}>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={row.replacedAt === null ? '' : 'text-fg-muted line-through'}>
                      {status}
                    </span>
                    {row.current ? (
                      <Badge tone={STATE_TONE[answer.state]}>
                        {t(
                          answer.state === 'settled'
                            ? `state.settled-${answer.settledBy ?? 'register'}`
                            : `state.${answer.state}`,
                        )}
                      </Badge>
                    ) : null}
                    {row.replacedAt === null ? null : (
                      <Badge tone="neutral">{t('corrected')}</Badge>
                    )}
                  </span>
                </td>
                <td
                  className={`${CARD_TABLE.labelled} whitespace-nowrap`}
                  data-label={t('col.from')}
                >
                  {from}
                </td>
                <td className={`${CARD_TABLE.labelled} whitespace-nowrap`} data-label={t('col.to')}>
                  {row.to}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('col.source')}>
                  {row.source}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('col.last-check')}>
                  {row.current ? check() : '-'}
                </td>
                {onCorrect === undefined ? null : (
                  <td className={CARD_TABLE.actions}>
                    {row.replacedAt === null ? (
                      <Button
                        variant="link"
                        size="sm"
                        className="-my-3 min-w-11 justify-end px-0 lg:-my-1.5"
                        aria-label={t('correct-of', { status, date: from })}
                        onClick={() =>
                          onCorrect({
                            kind: 'correct',
                            periodId: row.key,
                            registered: row.registered,
                            from: row.from,
                            differs: false,
                          })
                        }
                      >
                        {t('correct')}
                      </Button>
                    ) : null}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The register's last answers and the admins' changes, each behind its own button. */
function History({ view }: { readonly view: TaxRegistration }) {
  const t = useTranslations('sellers.tax');
  const locale = useLocale();
  const instant = useInstant();
  const said = (check: TaxCheck): string => {
    if (check.outcome !== 'active') return t(`register.${check.outcome}`);
    if (check.registered === null) return t('register.silent');
    if (!check.registered) return t('register.not-registered');
    return check.registeredFrom === null
      ? t('register.registered')
      : t('register.registered-from', { date: formatDate(check.registeredFrom, locale, 'UTC') });
  };
  /** "Registered from 1 Dec 2026"; null when the period is not in the list. */
  const periodText = (id: string): string | null => {
    const period = view.periods.find((one) => one.id === id);
    return period === undefined
      ? null
      : t('status-from', {
          status: t(period.registered ? 'registered' : 'not-registered'),
          date: formatDate(period.from, locale, 'UTC'),
        });
  };
  if (view.checks.length === 0 && view.changes.length === 0) return null;
  return (
    <div className="flex flex-col items-start gap-3">
      {view.checks.length === 0 ? null : (
        <Disclosure label={t('checks', { count: view.checks.length })}>
          {view.checks.map((check) => (
            <li key={check.at} className="flex flex-col gap-1 px-4 py-3 text-sm">
              <span className="font-medium">{said(check)}</span>
              <span className="text-fg-muted">{instant(check.at)}</span>
            </li>
          ))}
        </Disclosure>
      )}
      {view.changes.length === 0 ? null : (
        <Disclosure label={t('changes', { count: view.changes.length })}>
          {view.changes.map((change) => (
            <li key={change.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
              <span className="font-medium">
                {t(`change-kind.${change.kind}`, {
                  status:
                    (change.kind === 'confirm' ? null : periodText(change.periodId)) ??
                    t(change.registered ? 'registered' : 'not-registered'),
                })}
              </span>
              {change.replacedPeriodId === null ||
              periodText(change.replacedPeriodId) === null ? null : (
                <span className="text-fg-muted">
                  {t('change-before', { status: periodText(change.replacedPeriodId) ?? '' })}
                </span>
              )}
              <span className="text-fg-muted">
                {partsText(
                  [change.changedBy ?? t('unknown-admin'), instant(change.at)],
                  locale,
                  ', ',
                )}
              </span>
              <span className="wrap-anywhere">
                <bdi>{change.reason ?? t('reason-erased')}</bdi>
              </span>
              {change.kind === 'confirm' ? null : (
                <span className="text-fg-muted">
                  {t('change-orders', { count: change.ordersAffected })}
                </span>
              )}
              {change.evidence.map((file, index) =>
                file.removed ? (
                  <span key={file.id} className="text-fg-muted">
                    {t('evidence-expired', { n: index + 1 })}
                  </span>
                ) : (
                  <TaxEvidenceDownload
                    key={file.id}
                    sellerId={view.sellerId}
                    file={file}
                    n={index + 1}
                  />
                ),
              )}
            </li>
          ))}
        </Disclosure>
      )}
    </div>
  );
}

function Disclosure({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="flex w-full flex-col items-start gap-2">
      <Button
        variant="secondary"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {label}
        <Icon name={open ? 'chevron-up' : 'chevron-down'} />
      </Button>
      <ul
        id={id}
        aria-label={label}
        hidden={!open}
        className={`m-0 w-full list-none flex-col divide-y divide-line rounded-md border border-line p-0 ${open ? 'flex' : ''}`}
      >
        {children}
      </ul>
    </div>
  );
}
