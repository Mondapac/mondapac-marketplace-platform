'use client';

import { Banner, Button, Dialog, TextAreaField, TextField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { formatMinor } from '../../../shipping/money.ts';
import { isStepUpCancelled, useGuardedCall } from '../../../step-up/step-up.tsx';
import { totalMinorOf } from './add-model.ts';
import {
  API_INVOICES,
  GST_STEP_UP,
  gstFits,
  problemOf,
  type InvoiceDetail,
} from './invoice-types.ts';

const REASON_MAX = 500;

/**
 * The GST of a courier invoice from its paper (tax section, PR 0.7), for a file that did not state
 * it. The admin copies the figure; the panel offers none, because the platform never works it out.
 * A confirmed invoice asks for a two-step code for this invoice at this version.
 */
export function InvoiceGstDialog({
  invoice,
  csrfToken,
  onClose,
  onChanged,
}: {
  readonly invoice: InvoiceDetail;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** The invoice changed, here (`saved`) or meanwhile: read it again. */
  readonly onChanged: (saved: boolean) => void;
}) {
  const t = useTranslations('delivery-costs.invoices.check');
  const te = useTranslations('delivery-costs.invoices.error');
  const locale = useLocale();
  const call = useGuardedCall();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  /** How often Save was pressed: errors show from the first time, and take the focus each time. */
  const [tries, setTries] = useState(0);
  const tried = tries > 0;
  const fields = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const { currency, gst, totalMinor } = invoice;
  const money = (minor: string) => formatMinor(minor, currency, locale);

  const gstMinor = totalMinorOf(amount, currency);
  const amountError =
    gstMinor === null
      ? t('gst.amount-invalid')
      : gstFits(gstMinor, gst)
        ? undefined
        : t('gst.amount-range', { from: money(gst.fromMinor), to: money(gst.toMinor) });
  const reasonError = reason.trim() === '' ? t('gst.reason-required') : undefined;

  useEffect(() => {
    if (tries > 0) fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);

  async function save() {
    setTries((count) => count + 1);
    if (busy.current || amountError !== undefined || reasonError !== undefined) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await call<unknown>(
      'POST',
      `${API_INVOICES}/${encodeURIComponent(invoice.id)}/gst`,
      { version: invoice.version, gstMinor, reason: reason.trim() },
      csrfToken,
      { actionKey: GST_STEP_UP, subject: `${invoice.id}:${String(invoice.version)}` },
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      onClose();
      toast.success(t('gst.done', { number: invoice.number }));
      onChanged(true);
      return;
    }
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const why = problemOf(result.failure);
    setProblem(why === 'reason' ? t('gst.refused') : te(why));
    if (why === 'changed') onChanged(false);
  }

  return (
    <Dialog
      open
      size="form"
      title={t('gst.title', { number: invoice.number })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button loading={pending} onClick={() => void save()}>
            {t('gst.save')}
          </Button>
        </>
      }
    >
      <div ref={fields} className="flex flex-col gap-4">
        <p>{t('gst.body', { total: money(totalMinor) })}</p>
        {gst.entered === null ? null : <p>{t('gst.now', { amount: money(gst.entered.minor) })}</p>}
        <TextField
          label={t('gst.amount', { currency })}
          help={t('gst.amount-help')}
          inputMode="decimal"
          autoComplete="off"
          announceError
          value={amount}
          error={tried ? amountError : undefined}
          onChange={(event) => setAmount(event.target.value)}
        />
        <TextAreaField
          label={t('gst.reason')}
          help={t('gst.reason-help')}
          rows={3}
          maxLength={REASON_MAX}
          value={reason}
          error={tried ? reasonError : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
        {problem === null ? null : (
          <div role="alert">
            <Banner tone="critical">{problem}</Banner>
          </div>
        )}
      </div>
    </Dialog>
  );
}
