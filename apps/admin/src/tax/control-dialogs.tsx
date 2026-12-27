'use client';

import { Banner, Button, Dialog, TextAreaField, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { isOutdated } from './errors.ts';
import { daysValue, settingOf } from './settings-form.ts';
import {
  DAYS_CODE,
  MAX_DAYS,
  PROPOSAL_REASON_MAX,
  SECOND_ADMIN_CODE,
  SECOND_ADMINS_NEEDED,
  TAX_CONTROL_ACTION,
  TAX_PROPOSALS_PATH,
  type TaxControlCode,
  type TaxProposal,
  type TaxSettings,
} from './settings-types.ts';
import { useTaxCall } from './use-tax-call.ts';

const approvePath = (id: string) => `${TAX_PROPOSALS_PATH}/${encodeURIComponent(id)}/approve`;

/**
 * Change one of the two tax controls (ADR-0073 decision 10): the reason, then a two-step code for this
 * change only. While a second admin is required the change is only proposed here, and waits on the
 * page for another admin. A refusal or a closed code dialog keeps what was typed.
 */
export function ControlDialog({
  code,
  value,
  version,
  required,
  secondAdmins,
  csrfToken,
  onClose,
  onReload,
}: {
  readonly code: TaxControlCode;
  /** The value in force. */
  readonly value: string;
  readonly version: number;
  /** Whether a second admin is required now. */
  readonly required: boolean;
  readonly secondAdmins: number | null;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReload: () => Promise<TaxSettings | null>;
}) {
  const t = useTranslations('tax-settings.change');
  const errors = useTranslations('tax.error');
  const { send, pending, problem, clear } = useTaxCall(csrfToken);
  const [reason, setReason] = useState('');
  const [days, setDays] = useState(value);
  const [tries, setTries] = useState(0);
  /** The change is stored and waits, because its approval did not go through. */
  const [waits, setWaits] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  const isDays = code === DAYS_CODE;
  const next = isDays ? daysValue(days) : value === 'on' ? 'off' : 'on';
  const kind = isDays ? 'days' : next === 'on' ? 'turn-on' : 'turn-off';
  const tooFew = kind === 'turn-on' && secondAdmins !== null && secondAdmins < SECOND_ADMINS_NEEDED;
  const tried = tries > 0;
  const daysError = !tried
    ? undefined
    : next === null
      ? t('days-invalid', { max: MAX_DAYS })
      : next === value
        ? t('days-same')
        : undefined;
  const reasonError = tried && reason.trim() === '' ? t('reason-required') : undefined;
  const outdated = isOutdated(problem);

  useEffect(() => {
    if (tries > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);

  async function confirm() {
    setTries((n) => n + 1);
    setWaits(false);
    if (next === null || next === value || reason.trim() === '') return;
    const proposal = await send<{ readonly id: string; readonly subject: string }>(
      'POST',
      TAX_PROPOSALS_PATH,
      { code, value: next, expectedVersion: version, reason: reason.trim() },
    );
    if (proposal === null) return;
    if (required) {
      onClose();
      toast.success(t('proposed'));
      await onReload();
      return;
    }
    const approved = await send(
      'POST',
      approvePath(proposal.id),
      {},
      {
        actionKey: TAX_CONTROL_ACTION,
        subject: proposal.subject,
      },
    );
    if (approved === null) {
      const now = await onReload();
      // Without the code the change stays on the page as one that waits; an approval whose answer
      // was lost on the way is in force.
      setWaits(now?.proposals.some(({ id }) => id === proposal.id) ?? false);
      if (now === null || settingOf(now, code).value !== next) return;
      onClose();
      toast.success(t(`done-${kind}`));
      return;
    }
    onClose();
    toast.success(t(`done-${kind}`));
    await onReload();
  }

  return (
    <Dialog
      open
      size="form"
      title={t(`title-${kind}`)}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('back')}
          </Button>
          {outdated ? (
            <Button
              onClick={() =>
                void onReload().then((read) => {
                  if (!read) return;
                  // The switch may stand the other way now: the question would turn round.
                  if (!isDays) return onClose();
                  setWaits(false);
                  clear();
                })
              }
            >
              {t('reload')}
            </Button>
          ) : (
            <Button loading={pending} disabled={tooFew} onClick={() => void confirm()}>
              {required ? t('propose') : t(`confirm-${kind}`)}
            </Button>
          )}
        </>
      }
    >
      <div ref={form} className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{errors(problem)}</Banner>}
        {waits ? <Banner tone="attention">{t('waits')}</Banner> : null}
        {tooFew ? <Banner tone="attention">{t('too-few', { count: secondAdmins })}</Banner> : null}
        <p className="m-0">{t(`about-${kind}`)}</p>
        {kind === 'turn-on' ? (
          <ul className="m-0 flex list-disc flex-col gap-1 ps-5">
            <li>{t('on-rates')}</li>
            <li>{t('on-rules')}</li>
            <li>{t('on-blocked')}</li>
            <li>{t('on-counts')}</li>
          </ul>
        ) : null}
        {isDays ? (
          <TextField
            label={t('days')}
            help={t('days-help', { max: MAX_DAYS })}
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            required
            value={days}
            error={daysError}
            onChange={(event) => setDays(event.target.value)}
          />
        ) : null}
        <TextAreaField
          label={t('reason')}
          help={t('reason-help')}
          rows={3}
          required
          autoComplete="off"
          maxLength={PROPOSAL_REASON_MAX}
          value={reason}
          error={reasonError}
          onChange={(event) => setReason(event.target.value)}
        />
        <p className="m-0 text-sm text-fg-muted">{t(required ? 'second-note' : 'code-note')}</p>
      </div>
    </Dialog>
  );
}

/** Approve a waiting change: what it does and why, then the two-step code for it. */
export function ApproveDialog({
  proposal,
  name,
  from,
  to,
  csrfToken,
  onClose,
  onReload,
  onDone,
}: {
  readonly proposal: TaxProposal;
  readonly name: string;
  readonly from: string;
  readonly to: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReload: () => Promise<TaxSettings | null>;
  /** The row is gone after the reload: the page places the focus. */
  readonly onDone: () => void;
}) {
  const t = useTranslations('tax-settings.approve');
  const change = useTranslations('tax-settings.change');
  const errors = useTranslations('tax.error');
  const { send, pending, problem } = useTaxCall(csrfToken);

  async function approve() {
    const proof = { actionKey: TAX_CONTROL_ACTION, subject: proposal.subject };
    if ((await send('POST', approvePath(proposal.id), {}, proof)) === null) return;
    onClose();
    toast.success(t('done'));
    await onReload();
    onDone();
  }

  return (
    <Dialog
      open
      title={t('title')}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {change('back')}
          </Button>
          {isOutdated(problem) ? (
            <Button onClick={() => void onReload().then((read) => read && onClose())}>
              {change('reload')}
            </Button>
          ) : (
            <Button loading={pending} onClick={() => void approve()}>
              {t('confirm')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4 wrap-anywhere">
        {problem === null ? null : <Banner tone="critical">{errors(problem)}</Banner>}
        <p className="m-0 font-medium">{t('change', { name, from, to })}</p>
        {proposal.code === SECOND_ADMIN_CODE && proposal.value === 'on' ? (
          <p className="m-0">{change('on-blocked')}</p>
        ) : null}
        <p className="m-0">
          {t('reason')} <bdi>{proposal.reason}</bdi>
        </p>
        <p className="m-0 text-sm text-fg-muted">{change('code-note')}</p>
      </div>
    </Dialog>
  );
}
