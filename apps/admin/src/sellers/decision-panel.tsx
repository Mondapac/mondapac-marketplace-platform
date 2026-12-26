'use client';

import { ActionRow, Banner, Button, Card, Select, TextField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';
import {
  CHECKLIST_HELP_ID,
  ChecklistTicks,
  type TickGroup,
} from '../business-activities/checklist-ticks.tsx';
import { AskChangesForm, type ChangeToAsk } from './ask-changes-form.tsx';
import { decisionProblemOf, type DecisionProblem } from './decision-errors.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import type { ReviewRegister } from './review-types.ts';
import { listText } from '../shared/intl.ts';

const OUTCOMES = ['active', 'not-found', 'cancelled'] as const;

/** GET `sellers/admin/:sellerId/review/checklist` (business activities v2, phase 5). */
interface ChecklistBody {
  /** Whose activities: the set the seller carries, or, when it carries none, the one it asked for. */
  readonly source?: 'assigned' | 'requested' | 'none';
  /** The seller carries a set and asked for another one since; an approval keeps the carried one. */
  readonly requestDiffers?: boolean;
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
  | {
      readonly state: 'ready';
      readonly requestDiffers: boolean;
      readonly source: 'assigned' | 'requested' | 'none';
      readonly groups: readonly TickGroup[];
    };
/** The id of the line that says why Approve waits for the business activities. */
const ACTIVITIES_LINE_ID = 'review-activities-line';
const REASON_MAX = 2000;
/** One list, so that a render does not read as a new refusal. */
const NO_NOTES: readonly number[] = [];

/** A call of this panel: the manual register check, approve, ask for changes or reject. */
type Action = 'check' | 'approve' | 'changes' | 'reject';

/** Why Approve is blocked: only a register answer clears a "not found", never a manual check. */
function blockedKey(register: ReviewRegister): string {
  if (register.state === 'negative') return 'sellers.decision.blocked-negative';
  // A recorded manual check is what the API judges, also beside an active register answer.
  if (register.manualCheck !== null) return 'sellers.decision.blocked-manual';
  return register.lookup === 'none'
    ? 'sellers.decision.blocked-no-lookup'
    : 'sellers.decision.blocked';
}

type Step = 'idle' | 'confirm-approve' | 'changes' | 'reject';
type Notice = 'approved' | 'changes-requested' | 'rejected' | 'settling' | 'checked';

/**
 * Approve, ask for changes, reject and the manual register check of a pending seller application. The buttons act
 * on the revision the page was rendered with; the API refuses a decision on a newer one
 * (`review.not-current-revision`), and every answer re-reads the page. The seller's business
 * activities are named before Approve is pressed: a seller that carries none gets the ones it asked
 * for with the approval, and without any of them Approve is off and the line says what to do.
 */
export function DecisionPanel({
  sellerId,
  revisionId,
  register,
  decisionInProgress,
  canDecide,
  canCheck,
  canSettleTax = false,
  csrfToken,
}: {
  readonly sellerId: string;
  readonly revisionId: string;
  readonly register: ReviewRegister;
  readonly decisionInProgress: boolean;
  readonly canDecide: boolean;
  readonly canCheck: boolean;
  /** This reviewer may confirm a GST answer in the GST card of the page. */
  readonly canSettleTax?: boolean;
  readonly csrfToken: string;
}) {
  const pageLocale = useLocale();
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
  // Phase 5: the review checklist of the seller's activities, read with the panel and again when
  // Approve is chosen.
  const [checklist, setChecklist] = useState<Checklist>({ state: 'loading' });
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const [checklistRead, setChecklistRead] = useState(0);

  const locked = pending || decisionInProgress;
  // The running button keeps focus (loading, not disabled); only the others are locked.
  const lockedFor = (action: Action) => decisionInProgress || (pending && running !== action);
  const base = `sellers/admin/${sellerId}/review`;

  useEffect(() => {
    if (!canDecide) return;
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
        source: result.body.source ?? (result.body.activities.length === 0 ? 'none' : 'assigned'),
        requestDiffers: result.body.requestDiffers === true,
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
  }, [canDecide, base, revisionId, checklistRead, t]);
  const required =
    checklist.state === 'ready' ? checklist.groups.flatMap((group) => group.items) : [];
  const allTicked = required.every((item) => ticked.has(item.id));
  // An approval assigns only active activities; one the seller carries already may be inactive.
  const activitiesLine =
    checklist.state !== 'ready'
      ? null
      : checklist.source === 'requested' && !checklist.groups.every((group) => group.active)
        ? 'inactive'
        : checklist.source;
  const requestDiffers = checklist.state === 'ready' && checklist.requestDiffers;
  const noActivity = activitiesLine === 'none' || activitiesLine === 'inactive';
  const activityNames =
    checklist.state !== 'ready'
      ? ''
      : listText(
          checklist.groups.map((group) =>
            group.main ? t('sellers.decision.activities.main', { name: group.title }) : group.title,
          ),
          pageLocale,
        );
  const requestedMain =
    checklist.state === 'ready' && checklist.source === 'requested'
      ? checklist.groups.find((group) => group.main)
      : undefined;
  const requested =
    checklist.state !== 'ready' || requestedMain === undefined
      ? null
      : {
          mainActivityId: requestedMain.key,
          extraActivityIds: checklist.groups
            .filter((group) => !group.main)
            .map((group) => group.key),
        };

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
    } else if (
      result.failure.code === 'review.checklist-changed' ||
      result.failure.code === 'review.activity-required'
    ) {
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

  const askForChanges = (changes: readonly ChangeToAsk[]) =>
    send(
      'changes',
      'POST',
      `${base}/request-changes`,
      { revisionId, changes },
      () => 'changes-requested',
    );

  const problemBanner =
    problem === null ? null : (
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
    );

  const check = register.manualCheck;
  return (
    <Card title={t('sellers.decision.title')}>
      {decisionInProgress ? <Banner tone="info">{t('sellers.decision.in-progress')}</Banner> : null}
      {settling ? <Banner tone="info">{t('sellers.decision.notice.settling')}</Banner> : null}
      {step === 'changes' ? null : problemBanner}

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
          {register.taxHold === true ? (
            <Banner tone="attention">
              {canSettleTax ? (
                <>
                  {t('sellers.decision.blocked-tax')}{' '}
                  <a href="#gst" className="font-medium text-link underline">
                    {t('sellers.review.register.tax-hold-link')}
                  </a>
                </>
              ) : (
                t('sellers.decision.blocked-tax-other')
              )}
            </Banner>
          ) : null}
          {activitiesLine === null ? null : noActivity ? (
            <Banner tone="attention">
              <span id={ACTIVITIES_LINE_ID}>
                {t(`sellers.decision.activities.${activitiesLine}`, { names: activityNames })}
              </span>{' '}
              <Link
                href={`/sellers/${sellerId}?tab=selling`}
                className="font-medium text-link underline-offset-2 hover:underline"
              >
                {t('sellers.decision.activities.open')}
              </Link>
            </Banner>
          ) : (
            <p className="m-0 text-sm text-fg">
              {t(`sellers.decision.activities.${activitiesLine}`, { names: activityNames })}
            </p>
          )}
          {requestDiffers ? (
            <Banner tone="attention">
              {t('sellers.decision.activities.differs')}{' '}
              <Link
                href={`/sellers/${sellerId}?tab=selling`}
                className="font-medium text-link underline-offset-2 hover:underline"
              >
                {t('sellers.decision.activities.open')}
              </Link>
            </Banner>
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
                  disabled={
                    lockedFor('approve') || checklist.state !== 'ready' || noActivity || !allTicked
                  }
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
                        // The set this page showed: the API refuses when the seller asks for
                        // another one now.
                        ...(requested === null ? {} : { requestedActivities: requested }),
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
          {step === 'changes' ? (
            <AskChangesForm
              pending={running === 'changes'}
              disabled={lockedFor('changes')}
              notesInvalid={problem?.notesInvalid ?? NO_NOTES}
              problem={problemBanner}
              onSend={(changes) => void askForChanges(changes)}
              onCancel={() => setStep('idle')}
            />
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
                disabled={
                  locked || register.blocksApproval || register.taxHold === true || noActivity
                }
                {...(noActivity ? { 'aria-describedby': ACTIVITIES_LINE_ID } : {})}
                onClick={() => {
                  setProblem(null);
                  setSettling(false);
                  setTicked(new Set());
                  setMissing(new Set());
                  setChecklistRead((value) => value + 1);
                  setStep('confirm-approve');
                }}
              >
                {t('sellers.decision.approve')}
              </Button>
              <Button
                variant="secondary"
                disabled={locked}
                onClick={() => {
                  setProblem(null);
                  setSettling(false);
                  setStep('changes');
                }}
              >
                {t('sellers.decision.changes.button')}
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
