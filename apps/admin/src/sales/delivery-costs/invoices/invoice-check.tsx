'use client';

import {
  BackLink,
  Banner,
  Button,
  Card,
  Dialog,
  KpiCard,
  PageHeader,
  TextAreaField,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../../../api/client.ts';
import { longDay } from '../../../dashboard/kpi-format.ts';
import { dayInZone } from '../../../shared/format.ts';
import { listText } from '../../../shared/intl.ts';
import type { ListPagingMode } from '../../../shared/paged-list/types.ts';
import { formatMinor } from '../../../shipping/money.ts';
import { isStepUpCancelled, useGuardedCall } from '../../../step-up/step-up.tsx';
import { signedMinor } from '../report/report-format.ts';
import { InvoiceGstDialog } from './invoice-gst-dialog.tsx';
import { InvoiceLines } from './invoice-lines.tsx';
import { InvoiceBadge, usePeriodLabel } from './invoice-parts.tsx';
import { useFleetName } from '../use-fleet-name.ts';
import {
  API_INVOICES,
  INVOICES_PATH,
  problemOf,
  rowsOf,
  totalMatches,
  type InvoiceDetail,
} from './invoice-types.ts';

const REASON_MAX = 500;

/**
 * The check page of one courier invoice (delivery cost report, PR 3.4): the invoice against the
 * platform's own estimate, its lines with a decision for each problem, then Confirm. Confirm waits
 * until no line is left and says how many are; the total typed must match the file. Void takes a
 * reason and cannot be undone. Confirming, and voiding a confirmed invoice, ask for a two-step code.
 */
export function InvoiceCheck({
  initial,
  paging,
  accountId,
  marketId,
  csrfToken,
  zone,
  canManage,
  canOpenOrders,
}: {
  readonly initial: InvoiceDetail;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  /** The IANA zone of the page's times (ADR-0005). */
  readonly zone: string;
  readonly canManage: boolean;
  readonly canOpenOrders: boolean;
}) {
  const t = useTranslations('delivery-costs.invoices.check');
  const te = useTranslations('delivery-costs.invoices.error');
  const locale = useLocale();
  const fleetName = useFleetName();
  const periodLabel = usePeriodLabel();
  const call = useGuardedCall();
  const [invoice, setInvoice] = useState(initial);
  const [refreshKey, setRefreshKey] = useState(0);
  /** The last read of the header failed: the figures on show may be old. */
  const [stale, setStale] = useState(false);
  const [dialog, setDialog] = useState<'confirm' | 'void' | null>(null);
  const [gstOpen, setGstOpen] = useState(false);
  const changeGst = useRef<HTMLButtonElement>(null);
  const gstSaved = useRef(false);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const waitId = useId();
  const path = `${API_INVOICES}/${encodeURIComponent(invoice.id)}`;

  // The list asks for its tab counts on every refresh: the same answer renews the header.
  const loadCounts = useCallback(async () => {
    const result = await callApi<InvoiceDetail>(
      'GET',
      `shipping/admin/courier-invoices/${encodeURIComponent(invoice.id)}`,
    );
    setStale(!result.ok);
    if (!result.ok) return null;
    setInvoice(result.body);
    return result.body.counts;
  }, [invoice.id]);
  const refresh = useCallback(() => setRefreshKey((key) => key + 1), []);

  // "Enter GST" is gone once a GST is on show: the focus goes to the button that took its place.
  useLayoutEffect(() => {
    if (!gstSaved.current || invoice.gst.entered === null) return;
    gstSaved.current = false;
    changeGst.current?.focus();
  }, [invoice]);

  function open(next: 'confirm' | 'void') {
    setProblem(null);
    setReason('');
    setDialog(next);
  }

  async function send(action: 'confirm' | 'void') {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await call<unknown>(
      'POST',
      `${path}/${action}`,
      { version: invoice.version, ...(action === 'void' ? { reason: reason.trim() } : {}) },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      setDialog(null);
      toast.success(t(`${action}.done`, { number: invoice.number }));
      refresh();
      return;
    }
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const why = problemOf(result.failure);
    const rows = rowsOf(result.failure).map(({ rowNumber }) => rowNumber);
    setProblem(
      why === 'charge-taken'
        ? te('charge-taken-rows', {
            rows: listText(rows.map(String), locale),
            more: Math.max(0, (result.failure.details?.rowCount ?? rows.length) - rows.length),
          })
        : te(why),
    );
    if (why === 'changed') refresh();
  }

  const { counts, currency, gst, status, undecidedCount } = invoice;
  const gstUnknown = gst.unknownCount > 0 && gst.entered === null;
  const canEnterGst = canManage && status !== 'voided' && gst.unknownCount > 0;
  const money = (minor: string) => formatMinor(minor, currency, locale);
  const matches = totalMatches(invoice);
  const waiting =
    status !== 'open'
      ? null
      : !matches
        ? t('wait.mismatch')
        : undecidedCount > 0
          ? t('wait.lines', { count: undecidedCount })
          : null;

  const facts: readonly { readonly label: string; readonly value: ReactNode }[] = [
    { label: t('fact.courier'), value: fleetName(invoice.fleet) },
    { label: t('fact.issued'), value: longDay(invoice.issuedOn, locale) },
    { label: t('fact.deliveries'), value: periodLabel(invoice) ?? t('fact.no-days') },
    {
      label: t('fact.gst'),
      value: gst.none
        ? t('gst.none')
        : gst.entered !== null
          ? t('gst.entered', { amount: money(gst.entered.minor) })
          : gstUnknown
            ? t('gst.unknown')
            : money(gst.knownMinor),
    },
    ...(invoice.notOnInvoiceCount === null
      ? []
      : [
          {
            label: t('fact.not-on-invoice'),
            value: t('deliveries', { count: invoice.notOnInvoiceCount }),
          },
        ]),
    ...(invoice.confirmedAt === null
      ? []
      : [{ label: t('fact.confirmed'), value: dayInZone(invoice.confirmedAt, locale, zone) }]),
    ...(gst.entered === null
      ? []
      : [
          {
            label: t('fact.gst-entered'),
            value: dayInZone(gst.entered.at, locale, zone),
          },
          { label: t('fact.gst-reason'), value: gst.entered.reason },
        ]),
  ];

  const actions =
    !canManage || status === 'voided' ? undefined : (
      <>
        <Button variant="secondary" onClick={() => open('void')}>
          {t('void.button')}
        </Button>
        {status === 'open' ? (
          <>
            {waiting === null ? null : (
              <span id={waitId} className="text-sm text-fg-muted">
                {waiting}
              </span>
            )}
            <Button
              disabled={waiting !== null}
              {...(waiting === null ? {} : { 'aria-describedby': waitId })}
              onClick={() => open('confirm')}
            >
              {t('confirm.button')}
            </Button>
          </>
        ) : null}
      </>
    );

  return (
    <div className="flex flex-col gap-4">
      <BackLink href={INVOICES_PATH} label={t('back')} />
      <PageHeader
        title={invoice.number}
        badges={<InvoiceBadge invoice={invoice} />}
        actions={actions}
        actionsSlot={false}
      />

      {stale ? (
        <Banner tone="critical" title={t('stale.title')}>
          <p>{t('stale.body')}</p>
          <Button variant="secondary" className="mt-2" onClick={refresh}>
            {t('stale.retry')}
          </Button>
        </Banner>
      ) : null}
      {status === 'open' && !matches ? (
        <Banner tone="critical" title={t('mismatch.title')}>
          {t('mismatch.body', {
            typed: money(invoice.totalMinor),
            file: money(invoice.fileTotalMinor),
          })}
        </Banner>
      ) : null}
      {status === 'voided' ? (
        <Banner
          tone="info"
          title={t('voided.title', { day: dayInZone(invoice.voidedAt, locale, zone) })}
        >
          <span className="whitespace-pre-line wrap-anywhere">
            {invoice.voidReason ?? t('voided.no-reason')}
          </span>
        </Banner>
      ) : null}
      {status === 'confirmed' && invoice.disputedCount > 0 ? (
        <Banner tone="attention">{t('disputes', { count: invoice.disputedCount })}</Banner>
      ) : null}

      {gstUnknown && status !== 'voided' ? (
        <Banner tone="attention" title={t('gst.unknown-title')}>
          <p>
            {gst.unknownCount === invoice.lineCount
              ? t('gst.unknown-all')
              : t('gst.unknown-some', {
                  unknown: gst.unknownCount,
                  lines: invoice.lineCount,
                  known: money(gst.knownMinor),
                })}{' '}
            {canEnterGst ? t('gst.unknown-do') : null}
          </p>
          {canEnterGst ? (
            <Button variant="secondary" className="mt-2" onClick={() => setGstOpen(true)}>
              {t('gst.enter')}
            </Button>
          ) : null}
        </Banner>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          icon="receipt"
          tile="blue"
          label={t('kpi.total.label')}
          definition={t('kpi.total.help')}
          definitionLabel={t('kpi.what', { name: t('kpi.total.label') })}
          value={money(invoice.totalMinor)}
          scope={
            matches
              ? t('kpi.total.matches')
              : t('kpi.total.differs', { amount: money(invoice.fileTotalMinor) })
          }
        />
        <KpiCard
          icon="wallet"
          tile="aqua"
          label={t('kpi.estimate.label')}
          definition={t('kpi.estimate.help')}
          definitionLabel={t('kpi.what', { name: t('kpi.estimate.label') })}
          value={money(invoice.estimateMinor)}
          scope={
            invoice.unknownEstimateCount === 0
              ? t('deliveries', { count: invoice.estimatedCount })
              : t('kpi.estimate.unknown', {
                  count: invoice.estimatedCount,
                  unknown: invoice.unknownEstimateCount,
                })
          }
        />
        <KpiCard
          icon="sliders"
          tile="violet"
          label={t('kpi.difference.label')}
          definition={t('kpi.difference.help')}
          definitionLabel={t('kpi.what', { name: t('kpi.difference.label') })}
          value={signedMinor(invoice.differenceMinor, currency, locale)}
          scope={t(`kpi.difference.${status}`)}
        />
        <KpiCard
          icon="alert-circle"
          tile="slate"
          label={t('kpi.problems.label')}
          definition={t('kpi.problems.help')}
          definitionLabel={t('kpi.what', { name: t('kpi.problems.label') })}
          value={String(counts['problems'] ?? 0)}
          scope={t('kpi.problems.scope', {
            decided: invoice.decidedCount,
            matched: counts['matched'] ?? 0,
          })}
        />
      </div>

      <Card>
        <dl className="m-0 flex flex-wrap gap-x-10 gap-y-3 text-sm">
          {facts.map((fact) => (
            <div key={fact.label} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-fg-muted">{fact.label}</dt>
              <dd className="m-0 font-medium wrap-anywhere text-fg">{fact.value}</dd>
            </div>
          ))}
        </dl>
        {canEnterGst && !gstUnknown ? (
          <Button
            variant="secondary"
            ref={changeGst}
            className="mt-4 self-start"
            onClick={() => setGstOpen(true)}
          >
            {t('gst.change')}
          </Button>
        ) : null}
      </Card>

      <InvoiceLines
        invoice={invoice}
        paging={paging}
        accountId={accountId}
        marketId={marketId}
        csrfToken={csrfToken}
        canManage={canManage}
        canOpenOrders={canOpenOrders}
        refreshKey={refreshKey}
        loadCounts={loadCounts}
        onChanged={refresh}
      />

      {gstOpen ? (
        <InvoiceGstDialog
          invoice={invoice}
          csrfToken={csrfToken}
          onClose={() => setGstOpen(false)}
          onChanged={(saved) => {
            gstSaved.current = saved;
            refresh();
          }}
        />
      ) : null}
      {dialog === null ? null : (
        <Dialog
          open
          size="form"
          title={t(`${dialog}.title`, { number: invoice.number })}
          onClose={() => {
            if (!pending) setDialog(null);
          }}
          initialFocus={cancel}
          actions={
            <>
              <Button
                ref={cancel}
                variant="secondary"
                disabled={pending}
                onClick={() => setDialog(null)}
              >
                {t('cancel')}
              </Button>
              <Button
                variant={dialog === 'void' ? 'destructive-solid' : 'primary'}
                loading={pending}
                disabled={dialog === 'void' && reason.trim() === ''}
                onClick={() => void send(dialog)}
              >
                {t(`${dialog}.button`)}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <p>{t(dialog === 'void' ? `void.body-${status}` : 'confirm.body')}</p>
            {dialog === 'confirm' && invoice.disputedCount > 0 ? (
              <p>{t('confirm.disputes', { count: invoice.disputedCount })}</p>
            ) : null}
            {dialog === 'void' ? (
              <TextAreaField
                label={t('void.reason')}
                help={t('void.reason-help')}
                rows={3}
                maxLength={REASON_MAX}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            ) : null}
            {problem === null ? null : (
              <div role="alert">
                <Banner tone="critical">{problem}</Banner>
              </div>
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}
