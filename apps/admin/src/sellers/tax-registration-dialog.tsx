'use client';

import { Banner, Button, Dialog, RadioGroup, TextAreaField, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useLayoutEffect, useRef, useState } from 'react';
import type { ApiResult } from '../api/client.ts';
import { useCloseGuard } from '../categories/close-guard.tsx';
import { formatDate } from '@mondapac/ui/format';
import { isStepUpCancelled, useGuardedCall, type ProofSubject } from '../step-up/step-up.tsx';
import { TaxEvidenceField, type PickedEvidence } from './tax-evidence.tsx';
import {
  REASON_MAX,
  TAX_CHANGE_PROOF,
  draftBodyOf,
  fieldErrorsOf,
  startForm,
  taxProblemOf,
  type TaxForm,
  type TaxProblem,
  type TaxSubject,
} from './tax-registration-model.ts';
import { taxRegistrationPath, type TaxDraft } from './tax-registration-types.ts';

const DATE_PROBLEMS: readonly string[] = ['order', 'future', 'range'];

/**
 * Record, change, correct or confirm a seller's GST answer (tax section PR 0.5; ADR-0073 decisions
 * 2.6, 2.7 and 10.1). First the values, the reason and the evidence; the API stores them as a draft
 * and counts the paid orders of the changed time. Then the admin reads what the change does and
 * saves it with a two-step code that covers this draft only.
 */
export function TaxRegistrationDialog({
  sellerId,
  subject,
  today,
  csrfToken,
  onClose,
  onReload,
  onSaved,
}: {
  readonly sellerId: string;
  readonly subject: TaxSubject;
  /** Today on the seller's clock, `YYYY-MM-DD`. */
  readonly today: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReload: () => void;
  readonly onSaved: () => void;
}) {
  const t = useTranslations('sellers.tax');
  const locale = useLocale();
  const guarded = useGuardedCall();
  const [form, setForm] = useState<TaxForm>(() => startForm(subject));
  const [files, setFiles] = useState<readonly PickedEvidence[]>([]);
  const [tried, setTried] = useState(false);
  const [draft, setDraft] = useState<TaxDraft | null>(null);
  const [problem, setProblem] = useState<TaxProblem | null>(null);
  const [pending, setPending] = useState(false);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const effectRef = useRef<HTMLUListElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const reviewing = draft !== null;
  // The two steps share one dialog: focus goes to what the change does, and back to the form. In the
  // same commit as the step: a passive effect runs a task later, when the button that had the focus
  // may be gone and the page holds it.
  useLayoutEffect(() => {
    if (reviewing) effectRef.current?.focus();
    else if (moved.current) formRef.current?.querySelector<HTMLElement>('input, textarea')?.focus();
    moved.current = reviewing;
  }, [reviewing]);
  const { kind } = subject;
  // An open report says otherwise: this change ends it as not accepted.
  const closesReport = subject.openReport !== undefined && subject.openReport !== form.registered;
  const guard = useCloseGuard(form.reason.trim() !== '' || files.length > 0, onClose);
  const errors = tried ? fieldErrorsOf(subject, form, files.length, today) : {};
  // The API's answer about the date belongs to the date field while it is on screen.
  const dateProblem =
    problem !== null &&
    draft === null &&
    kind !== 'confirm' &&
    form.start === 'earlier' &&
    DATE_PROBLEMS.includes(problem.key)
      ? t(`error.${problem.key}`)
      : null;
  const errorOf = (field: keyof typeof errors) =>
    errors[field] === undefined ? undefined : t(`field.${errors[field]}`);
  const status = (registered: boolean) => t(registered ? 'registered' : 'not-registered');
  const day = (value: string) => formatDate(value, locale, 'UTC');

  /** One request at a time; null after a refusal, which then shows in the dialog. */
  async function post<T>(path: string, body: unknown, proof?: ProofSubject): Promise<T | null> {
    if (busy.current) return null;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const answer: ApiResult<T> = await guarded<T>(
      'POST',
      `${taxRegistrationPath(sellerId)}/${path}`,
      body,
      csrfToken,
      proof,
    );
    busy.current = false;
    setPending(false);
    if (answer.ok) return answer.body;
    if (isStepUpCancelled(answer)) return null;
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return null;
    }
    const next = taxProblemOf(answer.failure);
    setProblem(next);
    // The draft lasts 30 minutes and is used once: the form makes a new one.
    if (next.key === 'expired') setDraft(null);
    return null;
  }

  async function next() {
    setTried(true);
    if (Object.keys(fieldErrorsOf(subject, form, files.length, today)).length > 0) return;
    const stored = await post<TaxDraft>(
      'drafts',
      draftBodyOf(
        subject,
        form,
        files.map((file) => file.id),
      ),
    );
    if (stored !== null) setDraft(stored);
  }

  async function save() {
    if (draft === null) return;
    const saved = await post(
      'changes',
      { draftId: draft.draftId },
      { ...TAX_CHANGE_PROOF, subject: draft.subject },
    );
    if (saved !== null) onSaved();
  }

  /** What the change does, in one sentence. */
  const effect = (): string => {
    const to = status(form.registered === true);
    if (kind === 'confirm')
      return t(draft?.registerDiffers === true ? 'effect.confirm-differs' : 'effect.confirm', {
        status: to,
      });
    const from = form.start === 'now' ? null : day(form.from);
    if (kind === 'correct') return t('effect.correct', { status: to, date: from ?? '' });
    return from === null
      ? t('effect.now', { status: to })
      : t('effect.from', { status: to, date: from });
  };

  return (
    <>
      <Dialog
        open
        size="form"
        title={t(`dialog.${kind}`)}
        onClose={guard.requestClose}
        actions={
          <>
            <Button
              variant="secondary"
              disabled={pending}
              onClick={
                draft === null
                  ? guard.requestClose
                  : () => {
                      setProblem(null);
                      setDraft(null);
                    }
              }
            >
              {t(draft === null ? 'cancel' : 'back')}
            </Button>
            {problem?.reload === true ? (
              <Button onClick={onReload}>{t('reload')}</Button>
            ) : draft === null ? (
              <Button key="next" loading={pending} disabled={sending} onClick={() => void next()}>
                {t('next')}
              </Button>
            ) : (
              <Button key="save" loading={pending} onClick={() => void save()}>
                {t(kind === 'confirm' ? 'save-confirm' : 'save')}
              </Button>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {problem === null || dateProblem !== null ? null : (
            <Banner tone="critical">{t(`error.${problem.key}`)}</Banner>
          )}
          {draft !== null ? (
            <>
              <ul
                ref={effectRef}
                tabIndex={-1}
                className="m-0 flex list-disc flex-col gap-1 ps-5 outline-none"
                data-testid="tax-effect"
              >
                <li>{effect()}</li>
                {kind === 'confirm' ? null : (
                  <li>{t('effect.orders', { count: draft.ordersAffected })}</li>
                )}
                {kind === 'correct' ? <li>{t('effect.old-stays')}</li> : null}
                {closesReport ? <li>{t('effect.closes-report')}</li> : null}
                {kind !== 'confirm' && draft.registerDiffers ? (
                  <li>{t('effect.register-differs')}</li>
                ) : null}
              </ul>
              <p className="m-0 text-sm text-fg-muted">{t('code-note')}</p>
            </>
          ) : (
            <div ref={formRef} className="flex flex-col gap-4">
              {kind === 'change' ? (
                <p className="m-0">
                  {t('change-to', {
                    from: status(subject.registered === true),
                    to: status(form.registered === true),
                  })}
                </p>
              ) : kind === 'confirm' ? (
                <p className="m-0">
                  {t(subject.differs ? 'confirm-body-differs' : 'confirm-body', {
                    status: status(subject.registered === true),
                  })}
                </p>
              ) : (
                <RadioGroup
                  legend={t('status')}
                  name="tax-registered"
                  value={form.registered === null ? '' : String(form.registered)}
                  disabled={pending}
                  options={[true, false].map((value) => ({
                    value: String(value),
                    label: status(value),
                  }))}
                  note={
                    errorOf('registered') === undefined ? undefined : (
                      <span role="alert" className="text-critical-fg">
                        {errorOf('registered')}
                      </span>
                    )
                  }
                  onChange={(value) => setForm({ ...form, registered: value === 'true' })}
                />
              )}
              {kind === 'first' || kind === 'change' ? (
                <RadioGroup
                  legend={t('start')}
                  name="tax-start"
                  value={form.start}
                  disabled={pending}
                  options={(['now', 'earlier'] as const).map((value) => ({
                    value,
                    label: t(`start-${value}`),
                  }))}
                  onChange={(value) => {
                    if (dateProblem !== null) setProblem(null);
                    setForm({ ...form, start: value === 'earlier' ? 'earlier' : 'now' });
                  }}
                />
              ) : null}
              {kind === 'confirm' || form.start === 'now' ? null : (
                <TextField
                  type="date"
                  label={t('from-date')}
                  help={t('from-help')}
                  max={today}
                  disabled={pending}
                  value={form.from}
                  error={errorOf('from') ?? dateProblem ?? undefined}
                  announceError
                  onChange={(event) => {
                    if (dateProblem !== null) setProblem(null);
                    setForm({ ...form, from: event.target.value });
                  }}
                />
              )}
              <TextAreaField
                label={t('reason')}
                help={t('reason-help')}
                counter={t('reason-counter', { n: form.reason.trim().length, max: REASON_MAX })}
                error={errorOf('reason')}
                rows={3}
                value={form.reason}
                disabled={pending}
                required
                autoComplete="off"
                onChange={(event) => setForm({ ...form, reason: event.target.value })}
              />
              <TaxEvidenceField
                sellerId={sellerId}
                csrfToken={csrfToken}
                files={files}
                onFiles={setFiles}
                onBusy={setSending}
                error={errorOf('evidence')}
                disabled={pending}
              />
            </div>
          )}
        </div>
      </Dialog>
      {guard.dialog}
    </>
  );
}
