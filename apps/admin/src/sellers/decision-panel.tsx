'use client';

import { ActionRow, Banner, Button, Card, Select, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import {
  CHECKLIST_HELP_ID,
  ChecklistTicks,
  type TickGroup,
} from '../business-activities/checklist-ticks.tsx';
import { decisionProblemOf, type DecisionProblem } from './decision-errors.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import type { ReviewRegister } from './review-types.ts';

const OUTCOMES = ['active', 'not-found', 'cancelled'] as const;

/** GET `sellers/admin/:sellerId/review/checklist` (business activities v2, phase 5). */
interface ChecklistBody {
  readonly activities: readonly {
    readonly activityId: string;
    readonly code: string | null;
    readonly name: string | null;
    readonly active: boolean;
    readonly main: boolean;
    readonly items: readonly { readonly id: string; readonly text: string }[];
  }[];
}

type Checklist =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | { readonly state: 'ready'; readonly groups: readonly TickGroup[] };
const REASON_MAX = 2000;

/** A call of this panel: the manual register check, approve or reject. */
type Action = 'check' | 'approve' | 'reject';

/** Why Approve is blocked: only a register answer clears a "not found", never a manual check. */
function blockedKey(register: ReviewRegister): string {
  if (register.state === 'negative') return 'sellers.decision.blocked-negative';
  // A recorded manual check is what the API judges, also beside an active register answer.
  if (register.manualCheck !== null) return 'sellers.decision.blocked-manual';
  return register.lookup === 'none'
    ? 'sellers.decision.blocked-no-lookup'
    : 'sellers.decision.blocked';
}

type Step = 'idle' | 'confirm-approve' | 'reject';
type Notice = 'approved' | 'rejected' | 'settling' | 'checked';

/**
 * Approve, reject and the manual register check of a pending seller application. The buttons act
 * on the revision the page was rendered with; the API refuses a decision on a newer one
 * (`review.not-current-revision`), and every answer re-reads the page.
 */
export function DecisionPanel({
  sellerId,
  revisionId,
  register,
  decisionInProgress,
  canDecide,
  canCheck,
  csrfToken,
}: {
  readonly sellerId: string;
  readonly revisionId: string;
  readonly register: ReviewRegister;
  readonly decisionInProgress: boolean;
  readonly canDecide: boolean;
  readonly canCheck: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const instant = useInstant();
  const router = useRouter();
  const [step, setStep] = useState<Step>('idle');
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState('');
  // The call that is running, so only its own button shows the spinner; the others wait, locked.
  const [running, setRunning] = useState<Action | null>(null);
  const pending = running !== null;
  const [settling, setSettling] = useState(false);
  const [problem, setProblem] = useState<DecisionProblem | null>(null);
  const busy = useRef(false);
  // Phase 5: the review checklist of the seller's activities, read when Approve is chosen.
  const [checklist, setChecklist] = useState<Checklist>({ state: 'loading' });
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const [checklistRead, setChecklistRead] = useState(0);

  const locked = pending || decisionInProgress;
  // The running button keeps focus (loading, not disabled); only the others are locked.
  const lockedFor = (action: Action) => decisionInProgress || (pending && running !== action);
  const base = `sellers/admin/${sellerId}/review`;

  useEffect(() => {
    if (step !== 'confirm-approve') return;
    let live = true;
    setChecklist({ state: 'loading' });
    void callApi<ChecklistBody>(
      'GET',
      `${base}/checklist?${new URLSearchParams({ revisionId }).toString()}`,
    ).then((result) => {
      if (!live) return;
      if (!result.ok) {
        if (result.failure.status === 401) window.location.assign('/session-ended');
        else setChecklist({ state: 'failed' });
        return;
      }
      setChecklist({
        state: 'ready',
        groups: result.body.activities.map((activity) => ({
          key: activity.activityId,
          title: activity.name ?? activity.code ?? t('sellers.decision.checklist.gone'),
          main: activity.main,
          active: activity.active,
          items: activity.items,
        })),
      });
    });
    return () => {
      live = false;
    };
  }, [step, base, revisionId, checklistRead, t]);
  const required =
    checklist.state === 'ready' ? checklist.groups.flatMap((group) => group.items) : [];
  const allTicked = required.every((item) => ticked.has(item.id));
  async function send(
    action: Action,
    method: 'POST' | 'PUT',
    path: string,
    body: unknown,
    done: (status: number) => Notice,
  ): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setRunning(action);
    setProblem(null);
    setSettling(false);
    const result = await callApi<unknown>(method, path, body, csrfToken);
    busy.current = false;
    setRunning(null);
    if (result.ok) {
      const notice = done(result.status);
      const text = t(`sellers.decision.notice.${notice}`);
      // A rejection that is still being settled says so until the page is read again.
      if (notice === 'settling') setSettling(true);
      else toast.success(text);
      setStep('idle');
      setReason('');
      router.refresh();
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(decisionProblemOf(result.failure));
    // Phase 5: point at the items left, or read a checklist that changed meanwhile again.
    if (result.failure.code === 'review.checklist-incomplete') {
      setMissing(new Set(result.failure.details?.missing ?? []));
    } else if (result.failure.code === 'review.checklist-changed') {
      setTicked(new Set());
      setChecklistRead((value) => value + 1);
    }
  }

  function recordCheck(event: FormEvent) {
    event.preventDefault();
    if (outcome === '') return;
    void send(
      'check',
      'PUT',
      `${base}/manual-register-check`,
      { revisionId, observedOutcome: outcome },
      () => 'checked',
    );
  }

  function reject(event: FormEvent) {
    event.preventDefault();
    void send(
      'reject',
      'POST',
      `${base}/reject`,
      { revisionId, reason: reason.trim() },
      (status) => (status === 202 ? 'settling' : 'rejected'),
    );
  }

  const check = register.manualCheck;
  return (
    <Card title={t('sellers.decision.title')}>
      {decisionInProgress ? <Banner tone="info">{t('sellers.decision.in-progress')}</Banner> : null}
      {settling ? <Banner tone="info">{t('sellers.decision.notice.settling')}</Banner> : null}
      {problem === null ? null : (
        <Banner tone="critical">
          {t(problem.key)}
          {problem.reload ? (
            <>
              {' '}
              <Button variant="link" onClick={() => router.refresh()}>
                {t('sellers.decision.reload')}
              </Button>
            </>
          ) : null}
        </Banner>
      )}

      {canCheck ? (
        <form
          className="flex max-w-(--mp-size-form-max) flex-col gap-3"
          onSubmit={recordCheck}
          noValidate
        >
          <h3 className="font-medium">{t('sellers.decision.check.title')}</h3>
          <p className="text-sm text-fg-muted">
            {check === null
              ? t('sellers.decision.check.none')
              : t('sellers.decision.check.recorded', {
                  outcome: t(`sellers.decision.check.outcome.${check.observedOutcome}`),
                  when: instant(check.recordedAt),
                })}
          </p>
          <p className="text-sm text-fg-muted">{t('sellers.decision.check.help')}</p>
          <Select
            name="observedOutcome"
            label={t('sellers.decision.check.label')}
            value={outcome}
            placeholder={t('sellers.decision.choose')}
            options={OUTCOMES.map((value) => ({
              value,
              label: t(`sellers.decision.check.outcome.${value}`),
            }))}
            onChange={(event) => setOutcome(event.target.value)}
          />
          <ActionRow>
            <Button
              type="submit"
              variant="secondary"
              loading={running === 'check'}
              disabled={outcome === '' || lockedFor('check')}
            >
              {t('sellers.decision.check.save')}
            </Button>
          </ActionRow>
        </form>
      ) : null}

      {canDecide ? (
        <div className="flex flex-col gap-3">
          {register.blocksApproval ? (
            <Banner tone="attention">{t(blockedKey(register))}</Banner>
          ) : null}
          {step === 'confirm-approve' ? (
            <div className="flex flex-col gap-3">
              <p>{t('sellers.decision.approve-confirm')}</p>
              {checklist.state === 'loading' ? (
                <p className="m-0 text-sm text-fg-muted" role="status">
                  {t('sellers.decision.checklist.loading')}
                </p>
              ) : checklist.state === 'failed' ? (
                <Banner tone="critical">
                  {t('sellers.decision.checklist.failed')}{' '}
                  <Button variant="link" onClick={() => setChecklistRead((value) => value + 1)}>
                    {t('sellers.decision.checklist.retry')}
                  </Button>
                </Banner>
              ) : (
                <ChecklistTicks
                  groups={checklist.groups}
                  ticked={ticked}
                  missing={missing}
                  disabled={pending}
                  onChange={setTicked}
                />
              )}
              <ActionRow>
                <Button
                  loading={running === 'approve'}
                  disabled={lockedFor('approve') || checklist.state !== 'ready' || !allTicked}
                  {...(checklist.state === 'ready' && !allTicked
                    ? { 'aria-describedby': CHECKLIST_HELP_ID }
                    : {})}
                  onClick={() =>
                    void send(
                      'approve',
                      'POST',
                      `${base}/approve`,
                      {
                        revisionId,
                        ...(required.length === 0
                          ? {}
                          : { checklistItemIds: required.map((item) => item.id) }),
                      },
                      (status) => (status === 202 ? 'settling' : 'approved'),
                    )
                  }
                >
                  {t('sellers.decision.approve-yes')}
                </Button>
                <Button variant="secondary" disabled={pending} onClick={() => setStep('idle')}>
                  {t('sellers.decision.cancel')}
                </Button>
              </ActionRow>
            </div>
          ) : null}
          {step === 'reject' ? (
            <form
              className="flex max-w-(--mp-size-form-max) flex-col gap-3"
              onSubmit={reject}
              noValidate
            >
              <TextField
                name="reason"
                label={t('sellers.decision.reason')}
                help={t('sellers.decision.reason-help')}
                value={reason}
                maxLength={REASON_MAX}
                error={
                  problem?.reasonInvalid === true ? t('sellers.decision.reason-invalid') : undefined
                }
                onChange={(event) => setReason(event.target.value)}
              />
              <ActionRow>
                <Button
                  type="submit"
                  variant="destructive"
                  loading={running === 'reject'}
                  disabled={lockedFor('reject') || reason.trim() === ''}
                >
                  {t('sellers.decision.reject-yes')}
                </Button>
                <Button variant="secondary" disabled={pending} onClick={() => setStep('idle')}>
                  {t('sellers.decision.cancel')}
                </Button>
              </ActionRow>
            </form>
          ) : null}
          {step === 'idle' ? (
            <ActionRow>
              <Button
                disabled={locked || register.blocksApproval}
                onClick={() => {
                  setProblem(null);
                  setSettling(false);
                  setTicked(new Set());
                  setMissing(new Set());
                  setStep('confirm-approve');
                }}
              >
                {t('sellers.decision.approve')}
              </Button>
              <Button
                variant="destructive"
                disabled={locked}
                onClick={() => {
                  setProblem(null);
                  setSettling(false);
                  setStep('reject');
                }}
              >
                {t('sellers.decision.reject')}
              </Button>
            </ActionRow>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
