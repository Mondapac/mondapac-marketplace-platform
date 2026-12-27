'use client';

import { Banner, Button, Dialog, RadioGroup, toast } from '@mondapac/ui';
import { formatDate } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import { taxProblemOf, type TaxProblem } from './tax-registration-model.ts';
import {
  TAX_REPORT_REFUSALS,
  taxRegistrationPath,
  type TaxOpenReport,
  type TaxReportRefusal,
} from './tax-registration-types.ts';

/**
 * What the seller reported about its own GST status and nobody has settled (tax section PR 4.1;
 * ADR-0073 decision 2.6). It changes nothing by itself: a Platform Administrator records it with
 * evidence, or turns it down with a reason the seller reads in its panel.
 */
export function TaxReportNotice({
  sellerId,
  report,
  csrfToken,
  onReview,
  onChanged,
}: {
  readonly sellerId: string;
  readonly report: TaxOpenReport;
  readonly csrfToken: string;
  /** Absent for an admin who may only read. */
  readonly onReview?: () => void;
  /** The report ended, or the page is out of date. */
  readonly onChanged: () => void;
}) {
  const t = useTranslations('sellers.tax.report');
  const status = useTranslations('sellers.tax');
  const locale = useLocale();
  const instant = useInstant();
  const [turning, setTurning] = useState(false);
  const matched = report.status === 'matched';
  const said = status(report.registered ? 'registered' : 'not-registered');
  return (
    <Banner tone="attention" title={t(matched ? 'matched-title' : 'title')}>
      <p className="m-0">
        {report.effectiveFrom === null
          ? t('says', { status: said, sent: instant(report.createdAt) })
          : t('says-from', {
              status: said,
              date: formatDate(report.effectiveFrom, locale, 'UTC'),
              sent: instant(report.createdAt),
            })}
      </p>
      <p className="m-0">
        {t(matched ? 'matched-body' : onReview === undefined ? 'body-other' : 'body')}
      </p>
      {onReview === undefined ? null : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" onClick={onReview}>
            {t(matched ? 'fix' : 'review')}
          </Button>
          {matched ? null : (
            <Button variant="secondary" onClick={() => setTurning(true)}>
              {t('turn-down')}
            </Button>
          )}
        </div>
      )}
      {turning ? (
        <TurnDownDialog
          sellerId={sellerId}
          report={report}
          csrfToken={csrfToken}
          onClose={() => setTurning(false)}
          onChanged={() => {
            setTurning(false);
            onChanged();
          }}
        />
      ) : null}
    </Banner>
  );
}

function TurnDownDialog({
  sellerId,
  report,
  csrfToken,
  onClose,
  onChanged,
}: {
  readonly sellerId: string;
  readonly report: TaxOpenReport;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onChanged: () => void;
}) {
  const t = useTranslations('sellers.tax');
  const [refusal, setRefusal] = useState<TaxReportRefusal | null>(null);
  const [missing, setMissing] = useState(false);
  const [problem, setProblem] = useState<TaxProblem | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  async function turnDown() {
    if (refusal === null) {
      setMissing(true);
      return;
    }
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const answer = await callApi(
      'POST',
      `${taxRegistrationPath(sellerId)}/report/turn-down`,
      { reportId: report.id, version: report.version, refusal },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (answer.ok) {
      toast.success(t('report.turned-down'));
      onChanged();
    } else if (answer.failure.status === 401) window.location.assign('/session-ended');
    else setProblem(taxProblemOf(answer.failure));
  }

  return (
    <Dialog
      open
      title={t('report.dialog')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          {problem?.reload === true ? (
            <Button onClick={onChanged}>{t('reload')}</Button>
          ) : (
            <Button loading={pending} onClick={() => void turnDown()}>
              {t('report.turn-down')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{t(`error.${problem.key}`)}</Banner>}
        <p className="m-0">{t('report.dialog-body')}</p>
        <RadioGroup
          legend={t('report.why')}
          name="tax-report-refusal"
          value={refusal ?? ''}
          disabled={pending}
          options={TAX_REPORT_REFUSALS.map((value) => ({
            value,
            label: t(`report.refusal.${value}`),
          }))}
          error={missing ? t('report.why-missing') : undefined}
          onChange={(value) => {
            setRefusal(TAX_REPORT_REFUSALS.find((known) => known === value) ?? null);
            setMissing(false);
          }}
        />
      </div>
    </Dialog>
  );
}
