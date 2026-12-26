'use client';

import { Banner, Button, Dialog, Select, TextAreaField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { callApi } from '../api/client.ts';
import { SafeText } from '../offer-review/safe-text.tsx';
import { formatInstantInZone } from '../shared/format.ts';
import { dietDecisionProblemOf, type DietDecisionProblem } from './errors.ts';
import { DietReasonChips } from './reason-chips.tsx';
import {
  API_DIET_REVIEWS,
  DIET_NOTE_MAX,
  DIET_REPORT_REASONS,
  FREQUENT_REPORTER_REPORTS,
  FREQUENT_REPORTER_WINDOW_DAYS,
  DIET_REVIEW_REJECT_REASONS,
  NUTRIENTS,
  dietReviewName,
  type DietBuyerReports,
  type DietReviewDetail,
  type DietReviewRejectReason,
  type FoodNames,
} from './types.ts';
import { listText } from '../shared/intl.ts';

export type DietDecision = 'approve' | 'reject';

const noteLength = (text: string): number => text.trim().length;

/** A list of food codes by their names, or the "none" line. */
function Codes({
  codes,
  names,
  none,
}: {
  readonly codes: readonly string[];
  readonly names: Readonly<Record<string, string>>;
  readonly none: string;
}) {
  const pageLocale = useLocale();
  if (codes.length === 0) return <span className="text-fg-muted">{none}</span>;
  return (
    <span>
      {listText(
        codes.map((code) => names[code] ?? code),
        pageLocale,
      )}
    </span>
  );
}

/**
 * The buyers' reports of a mistake on the row: how many, per reason, and the abuse signal (a
 * report reopened approved facts; reports from accounts that report a lot). Counts only: the page
 * never learns which buyer reported. Nothing when no buyer reported.
 */
function BuyerReports({
  id,
  reports,
}: {
  readonly id: string;
  readonly reports: DietBuyerReports;
}) {
  const t = useTranslations('diet-review.buyer-reports');
  if (reports.count === 0) return null;
  const reasons = DIET_REPORT_REASONS.filter((code) => (reports.reasons[code] ?? 0) > 0);
  return (
    <section aria-labelledby={`reports-${id}`} className="flex flex-col gap-2">
      <h4 id={`reports-${id}`} className="m-0 text-sm font-semibold">
        {t('title', { count: reports.count })}
      </h4>
      {reports.reopenedApproval ? <Banner tone="attention">{t('reopened')}</Banner> : null}
      {reports.frequentReporters > 0 ? (
        <Banner tone="attention">
          {t('frequent', {
            count: reports.frequentReporters,
            reports: FREQUENT_REPORTER_REPORTS,
            days: FREQUENT_REPORTER_WINDOW_DAYS,
          })}
        </Banner>
      ) : null}
      <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
        {reasons.map((code) => (
          <div key={code} className="contents">
            <dt className="text-fg-muted">{t(`reason.${code}`)}</dt>
            <dd className="m-0 text-end rtl:text-start tabular-nums">{reports.reasons[code]}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * One row of the Diet review queue in the drawer: the product, its store and why it is checked,
 * the buyers' reports of a mistake (when there are any), then the food facts of the revision under review as the admin compares them with the pack label
 * (diet labels, Contains, May contain, the statement flag, the per-100 panel and the ingredients),
 * then Approve (an optional note, kept for admins) and Reject… (a reason code the seller is told,
 * in its own dialog). A decided row shows its decision and, for an admin holding the approve key,
 * the note. Every decision is the API's; the facts are plain text.
 */
export function DietReviewDetailView({
  row,
  names,
  csrfToken,
  zone,
  canApprove,
  onDecided,
  onReload,
  onDirtyChange,
  initialNote,
  onNoteChange,
}: {
  readonly row: DietReviewDetail;
  readonly names: FoodNames;
  readonly csrfToken: string;
  readonly zone: string;
  readonly canApprove: boolean;
  readonly onDecided: (decided: DietDecision) => void;
  readonly onReload: () => void;
  readonly onDirtyChange?: (dirty: boolean) => void;
  /** The note typed before a reload of the same row, so a reload keeps it. */
  readonly initialNote?: string;
  readonly onNoteChange?: (note: string) => void;
}) {
  const t = useTranslations('diet-review.detail');
  const te = useTranslations('diet-review.decide-error');
  const tn = useTranslations('diet-review.nutrient');
  const tj = useTranslations('diet-review.reject-reason');
  const locale = useLocale();
  const busy = useRef(false);
  const [note, setNote] = useState(initialNote ?? '');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<DietDecisionProblem | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const open = row.status === 'open';
  const decidable = open && canApprove;
  const tooLong = noteLength(note) > DIET_NOTE_MAX;

  useEffect(() => {
    onDirtyChange?.(note !== '');
    onNoteChange?.(note);
  }, [note, onDirtyChange, onNoteChange]);

  async function approve() {
    if (busy.current || tooLong) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const trimmed = note.trim();
    const result = await callApi<unknown>(
      'POST',
      `${API_DIET_REVIEWS}/${row.id}/approve`,
      trimmed === '' ? { version: row.version } : { version: row.version, note: trimmed },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      toast.success(t('done-approve'));
      onDecided('approve');
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(dietDecisionProblemOf(result.failure));
  }

  const facts = row.facts;
  const decidedAt = row.decidedAt === null ? '-' : formatInstantInZone(row.decidedAt, locale, zone);
  const nutrientRows =
    facts === null ? [] : NUTRIENTS.filter((key) => typeof facts.nutrition[key] === 'number');
  return (
    <div className="flex min-h-full flex-col gap-4">
      <header className="flex flex-col gap-2">
        <h3 className="m-0 text-base font-semibold break-words">
          <SafeText text={dietReviewName(row)} />
        </h3>
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-fg-muted">{t('product')}</dt>
          <dd className="m-0 min-w-0 break-words">
            <a
              className="font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
              href={`/catalog/products/${encodeURIComponent(row.productId)}/edit`}
            >
              <bdi>{row.productCode ?? t('product-link')}</bdi>
            </a>
          </dd>
          <dt className="text-fg-muted">{t('seller')}</dt>
          <dd className="m-0 min-w-0 break-words">
            {row.sellerId === null ? (
              t('platform')
            ) : (
              <a
                className="font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
                href={`/sellers/${encodeURIComponent(row.sellerId)}`}
              >
                {row.storeName === null ? t('seller-unnamed') : <SafeText text={row.storeName} />}
              </a>
            )}
          </dd>
          <dt className="text-fg-muted">{t('why')}</dt>
          <dd className="m-0">
            <DietReasonChips reasons={row.reasons} />
          </dd>
          <dt className="text-fg-muted">{t('opened')}</dt>
          <dd className="m-0">{formatInstantInZone(row.openedAt, locale, zone)}</dd>
        </dl>
      </header>

      {open ? (
        <p className="m-0 text-sm text-fg-muted">{t('open-help')}</p>
      ) : (
        <Banner
          tone={
            row.status === 'rejected' ? 'critical' : row.status === 'approved' ? 'success' : 'info'
          }
        >
          {row.status === 'rejected'
            ? t('decided-rejected', {
                at: decidedAt,
                reason: row.rejectReason === null ? '-' : tj(row.rejectReason),
              })
            : row.status === 'approved'
              ? t('decided-approved', { at: decidedAt })
              : t('decided-superseded', { at: decidedAt })}
        </Banner>
      )}
      {typeof row.note === 'string' && row.note !== '' ? (
        <p className="m-0 text-sm break-words">
          <span className="font-medium">{t('note-saved')}</span> <SafeText text={row.note} />
        </p>
      ) : null}

      {row.buyerReports === undefined ? null : (
        <BuyerReports id={row.id} reports={row.buyerReports} />
      )}

      <section aria-labelledby={`facts-${row.id}`} className="flex flex-col gap-3">
        <h4 id={`facts-${row.id}`} className="m-0 text-sm font-semibold">
          {t('facts')}
        </h4>
        {facts === null ? (
          <Banner tone="attention">{t('facts-unavailable')}</Banner>
        ) : (
          <>
            {facts.energyMismatch ? <Banner tone="attention">{t('energy-mismatch')}</Banner> : null}
            <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-fg-muted">{t('diet')}</dt>
              <dd className="m-0 break-words">
                <Codes codes={facts.diet} names={names.diets} none={t('none')} />
              </dd>
              <dt className="text-fg-muted">{t('contains')}</dt>
              <dd className="m-0 break-words font-medium">
                <Codes codes={facts.contains} names={names.allergens} none={t('none')} />
              </dd>
              <dt className="text-fg-muted">{t('may-contain')}</dt>
              <dd className="m-0 break-words">
                <Codes codes={facts.mayContain} names={names.allergens} none={t('none')} />
              </dd>
              <dt className="text-fg-muted">{t('statement')}</dt>
              <dd className="m-0">
                {facts.statementComplete ? t('statement-complete') : t('statement-partial')}
              </dd>
            </dl>
            {nutrientRows.length === 0 ? (
              <p className="m-0 text-sm text-fg-muted">{t('no-nutrition')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full max-w-sm border-collapse text-sm">
                  <caption className="pb-1 text-start font-medium">
                    {facts.basis === 'per-100ml' ? t('per-100ml') : t('per-100g')}
                  </caption>
                  <tbody>
                    {nutrientRows.map((key) => (
                      <tr key={key} className="border-t border-line">
                        <th scope="row" className="py-1 text-start font-normal text-fg-muted">
                          {tn(key)}
                        </th>
                        <td className="py-1 text-end rtl:text-start tabular-nums">
                          {tn(`value.${key === 'energy' ? 'kj' : key === 'sodium' ? 'mg' : 'g'}`, {
                            value: facts.nutrition[key]!,
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex flex-col gap-1 text-sm">
              <span className="text-fg-muted">{t('ingredients')}</span>
              {facts.ingredients === null ? (
                <span className="text-fg-muted">{t('none')}</span>
              ) : (
                <p className="m-0 break-words whitespace-pre-line">
                  <SafeText text={facts.ingredients} />
                </p>
              )}
            </div>
          </>
        )}
      </section>

      {decidable ? (
        <div className="sticky -bottom-4 -mx-4 mt-auto -mb-4 flex flex-col gap-3 border-t border-line bg-surface px-4 py-3 pb-4 sm:-mx-6 sm:px-6">
          {problem === null ? null : (
            <div role="alert">
              <Banner tone="critical">
                {te(problem.key)}
                {problem.reload ? (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="font-semibold underline focus-visible:outline-2 focus-visible:outline-focus"
                      onClick={onReload}
                    >
                      {te('reload')}
                    </button>
                  </>
                ) : null}
              </Banner>
            </div>
          )}
          <TextAreaField
            name="note"
            label={t('note')}
            help={t('note-help')}
            rows={2}
            value={note}
            disabled={pending}
            error={tooLong ? t('note-too-long', { max: DIET_NOTE_MAX }) : undefined}
            counter={t('note-counter', { count: noteLength(note), max: DIET_NOTE_MAX })}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button loading={pending} disabled={pending || tooLong} onClick={() => void approve()}>
              {t('approve')}
            </Button>
            <Button
              variant="destructive"
              disabled={pending || tooLong}
              onClick={() => setRejecting(true)}
            >
              {t('reject')}
            </Button>
          </div>
        </div>
      ) : open ? (
        <p className="m-0 text-sm text-fg-muted">{t('view-only')}</p>
      ) : null}

      {rejecting
        ? createPortal(
            <RejectDialog
              row={row}
              note={note}
              csrfToken={csrfToken}
              onClose={() => setRejecting(false)}
              onDone={() => {
                setRejecting(false);
                onDecided('reject');
              }}
              onReload={() => {
                setRejecting(false);
                onReload();
              }}
            />,
            document.body,
          )
        : null}
    </div>
  );
}

/**
 * Reject the food facts: a reason code the seller is told (never free text to the seller) and the
 * note typed in the drawer, then a red confirm. Focus starts on Cancel, so Enter never rejects.
 */
function RejectDialog({
  row,
  note,
  csrfToken,
  onClose,
  onDone,
  onReload,
}: {
  readonly row: DietReviewDetail;
  readonly note: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
  readonly onReload: () => void;
}) {
  const t = useTranslations('diet-review.reject');
  const tj = useTranslations('diet-review.reject-reason');
  const te = useTranslations('diet-review.decide-error');
  const cancel = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const [reason, setReason] = useState<DietReviewRejectReason | ''>('');
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<DietDecisionProblem | null>(null);
  const trimmed = note.trim();

  async function submit() {
    setTouched(true);
    if (busy.current || reason === '' || noteLength(note) > DIET_NOTE_MAX) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<unknown>(
      'POST',
      `${API_DIET_REVIEWS}/${row.id}/reject`,
      { version: row.version, reason, ...(trimmed === '' ? {} : { note: trimmed }) },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      toast.success(t('done'));
      onDone();
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(dietDecisionProblemOf(result.failure));
  }

  return (
    <Dialog
      open
      title={t('title')}
      initialFocus={cancel}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button ref={cancel} variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="destructive-solid"
            className="enabled:bg-critical-fg! enabled:text-surface!"
            loading={pending}
            disabled={pending || noteLength(note) > DIET_NOTE_MAX}
            onClick={() => void submit()}
          >
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="m-0 font-medium text-fg wrap-anywhere">
          <SafeText text={dietReviewName(row)} />
        </p>
        <p className="m-0 text-sm">{t('body')}</p>
        {problem === null ? null : (
          <div role="alert">
            <Banner tone="critical">
              {te(problem.key)}
              {problem.reload ? (
                <>
                  {' '}
                  <button
                    type="button"
                    className="font-semibold underline focus-visible:outline-2 focus-visible:outline-focus"
                    onClick={onReload}
                  >
                    {te('reload')}
                  </button>
                </>
              ) : null}
            </Banner>
          </div>
        )}
        <Select
          name="reason"
          label={t('reason')}
          value={reason}
          placeholder={t('reason-choose')}
          required
          disabled={pending}
          error={touched && reason === '' ? t('reason-required') : undefined}
          options={DIET_REVIEW_REJECT_REASONS.map((value) => ({ value, label: tj(value) }))}
          onChange={(event) => setReason(event.target.value as DietReviewRejectReason)}
        />
        {trimmed === '' ? null : <p className="m-0 text-sm text-fg-muted">{t('note-kept')}</p>}
      </div>
    </Dialog>
  );
}
