'use client';

import {
  Banner,
  Button,
  Card,
  ConfirmAction,
  Dialog,
  LoadError,
  SwitchRow,
  TextField,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useCouponCommand } from '../coupons/coupon-commands.ts';
import type { CouponOptions } from '../coupons/types.ts';
import { useRead } from '../coupons/use-options.ts';
import { FormSaveBar, useEditorLeaveGuard } from '../shared/form-save-bar.tsx';
import { formatInstantInZone } from '../shared/format.ts';
import { MoneyField } from '../wallet/money-field.tsx';
import { exampleAmount, formatMinor } from '../wallet/money.ts';
import { CostCheckCard } from './cost-check-card.tsx';
import { HistoryPanel } from './history-panel.tsx';
import {
  isSameProgram,
  leavesTestMode,
  programFormOf,
  programProblemsFromApi,
  readProgramForm,
  type ProgramField,
  type ProgramForm,
  type ProgramProblems,
  type SideForm,
} from './program-form.ts';
import { referralProblemOf, type ReferralProblem } from './referral-commands.ts';
import { ProgramBadges, TermsSummary } from './referral-words.tsx';
import { SideCard } from './side-card.tsx';
import {
  PROGRAM_PATH,
  SIDES,
  type CostCheck,
  type Program,
  type Side,
  type Terms,
  type TermsDraft,
} from './types.ts';
import { useCostCheck } from './use-cost-check.ts';

/**
 * The Rewards tab (marketing plan PR 3.3): whether the reward takes new invites, what the buyer who
 * invites and the friend get, its limits, and what one friend can cost. A viewer reads the
 * published version; a publisher changes a draft and publishes it with a two-step code.
 */
export function ProgramView({
  initial,
  publisher,
  csrfToken,
  zone,
}: {
  readonly initial: Program;
  readonly publisher: boolean;
  readonly csrfToken: string;
  /** The IANA zone the page shows its times in (ADR-0005). */
  readonly zone: string;
}) {
  const t = useTranslations('buyer-referral');
  const tp = useTranslations('buyer-referral.program');
  const locale = useLocale();
  const [program, setProgram] = useState(initial);
  // A new key after a publish or a reload: the form starts again from what is published.
  const [round, setRound] = useState(0);
  const [history, setHistory] = useState(false);
  const { current, currency } = program;

  async function reload() {
    const result = await callApi<Program>('GET', PROGRAM_PATH);
    if (result.ok) {
      setProgram(result.body);
      setRound((count) => count + 1);
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else toast.error(t(`problem.${referralProblemOf(result.failure)}`));
  }
  const published = (terms: Terms, keepForm: boolean) => {
    setProgram((now) => ({ ...now, current: terms }));
    if (!keepForm) setRound((count) => count + 1);
  };

  const historyWith = (nameOf: NameOf | undefined) =>
    history ? (
      <HistoryPanel
        currency={currency}
        zone={zone}
        nameOf={nameOf}
        onClose={() => setHistory(false)}
      />
    ) : null;
  const status = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        {current === null ? null : <ProgramBadges {...current} />}
        <p className="text-sm text-fg-muted">
          {current === null
            ? tp('never')
            : tp('version', {
                version: current.version,
                when: formatInstantInZone(current.publishedAt, locale, zone),
              })}
        </p>
        {current === null ? null : (
          <p className="text-sm text-fg-muted">
            {tp('used', {
              used: formatMinor(program.usedInMonthMinor, currency, locale),
              budget: formatMinor(current.monthlyBudgetMinor, currency, locale),
            })}
          </p>
        )}
      </div>
      {current === null ? null : (
        <Button variant="secondary" onClick={() => setHistory(true)}>
          {t('history.open')}
        </Button>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {program.testModeOnly ? <Banner tone="info">{tp('test-mode-only')}</Banner> : null}
      {publisher ? (
        <ProgramEditor
          key={round}
          program={program}
          status={status}
          history={historyWith}
          csrfToken={csrfToken}
          onPublished={published}
          onReload={() => void reload()}
        />
      ) : (
        <Card title={tp('title')}>
          {status}
          {current === null ? null : <TermsSummary terms={current} currency={currency} />}
        </Card>
      )}
      {publisher ? null : historyWith(undefined)}
    </div>
  );
}

type NameOf = (promotionId: string) => string | undefined;
type Asked = { readonly kind: 'publish'; readonly draft: TermsDraft } | { readonly kind: 'off' };

function ProgramEditor({
  program,
  status,
  history,
  csrfToken,
  onPublished,
  onReload,
}: {
  readonly program: Program;
  readonly status: React.ReactNode;
  /** The open history, with the names of the promotions that are read here. */
  readonly history: (nameOf: NameOf) => React.ReactNode;
  readonly csrfToken: string;
  /** `keepForm`: only the state changed, so what is typed stays. */
  readonly onPublished: (terms: Terms, keepForm: boolean) => void;
  readonly onReload: () => void;
}) {
  const t = useTranslations('buyer-referral');
  const tp = useTranslations('buyer-referral.program');
  const tf = useTranslations('buyer-referral.form');
  const tc = useTranslations('buyer-referral.cost');
  const tl = useTranslations('load');
  const locale = useLocale();
  const command = useCouponCommand(csrfToken);
  const { read, retry } = useRead<CouponOptions>(`${PROGRAM_PATH}/options`);
  const { current, currency, limits } = program;
  const [saved] = useState(() => programFormOf(program));
  const [form, setForm] = useState<ProgramForm>(saved);
  const [touched, setTouched] = useState<ReadonlySet<ProgramField>>(new Set());
  const [attempts, setAttempts] = useState(0);
  /** What the API refused, kept until its field is edited. */
  const [refused, setRefused] = useState<ProgramProblems>({});
  const [problem, setProblem] = useState<ReferralProblem | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  /** Another admin's version came in while this draft was open: publishing it would undo theirs. */
  const [overtaken, setOvertaken] = useState(false);
  const body = useRef<HTMLFormElement>(null);

  // The first version turns the reward on; later ones leave the switch where it is.
  const enabled = current?.enabled ?? true;
  const answer = readProgramForm(form, program, enabled);
  const draft = answer.ok ? answer.draft : null;
  const cost = useCostCheck<CostCheck>(`${PROGRAM_PATH}/preview`, draft, csrfToken);
  const found = cost.state.kind === 'ready' ? programProblemsFromApi(cost.state.check.fields) : {};
  const local: ProgramProblems = answer.ok ? {} : answer.problems;
  const dirty = !isSameProgram(form, saved);
  const nameOf: NameOf = (id) =>
    read.state === 'ready' ? read.body.promotions.find((one) => one.id === id)?.name : undefined;
  const guard = useEditorLeaveGuard(dirty, t('title'));
  const most = formatMinor(limits.maxRewardMinor, currency, locale);

  // After a publish that failed, the first wrong field takes the focus.
  useEffect(() => {
    if (attempts > 0) body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempts]);

  function change(patch: Partial<ProgramForm>, ...fields: readonly ProgramField[]) {
    setForm((now) => ({ ...now, ...patch }));
    setProblem((now) => (now === 'check' ? null : now));
    setRefused((now) => {
      const rest = { ...now };
      for (const field of fields) delete rest[field];
      return rest;
    });
  }
  const changeSide =
    (side: Side) =>
    (patch: Partial<SideForm>, ...fields: ProgramField[]) =>
      change({ [side]: { ...form[side], ...patch } }, ...fields);
  const touch = (field: ProgramField) => setTouched((now) => new Set(now).add(field));
  const errorOf = (field: ProgramField): string | undefined => {
    const code =
      refused[field] ??
      (attempts > 0 || touched.has(field) ? local[field] : undefined) ??
      found[field];
    return code === undefined
      ? undefined
      : tf(`error.${code}`, {
          example: exampleAmount(currency),
          most,
          days: limits.qualifyWithinDays,
          friends: limits.maxRewardedPerReferrer,
        });
  };
  const text = (field: 'minFirstOrder' | 'days' | 'maxFriends' | 'budget') => ({
    value: form[field],
    error: errorOf(field),
    onBlur: () => touch(field),
    onChange: (event: { target: { value: string } }) =>
      change({ [field]: event.target.value }, field),
  });

  function ask(on: boolean) {
    if (overtaken) {
      setProblem('program-changed');
      return;
    }
    const next = readProgramForm(form, program, on);
    if (!next.ok || Object.keys(found).length > 0) {
      setProblem('check');
      setAttempts((count) => count + 1);
      return;
    }
    setProblem(null);
    setAsked({ kind: 'publish', draft: next.draft });
  }
  async function run() {
    if (asked === null) return;
    setProblem(null);
    const off = asked.kind === 'off';
    const result = await command.run<Terms>(
      `${PROGRAM_PATH}/${off ? 'turn-off' : 'publish'}`,
      off ? {} : { ...asked.draft, expectedVersion: current?.version ?? 0 },
    );
    if (result.kind === 'silent') return;
    if (result.kind === 'done') {
      setAsked(null);
      toast.success(tp(off ? 'done-off' : 'done-publish', { version: result.body.version }));
      // Turning off keeps the terms published last, and those may be another admin's by now.
      const same = isSameProgram(programFormOf({ ...program, current: result.body }), saved);
      if (off && dirty && !same) {
        setOvertaken(true);
        setProblem('program-changed');
      }
      onPublished(result.body, off && (same || dirty));
      return;
    }
    const named = referralProblemOf(result.failure);
    setProblem(named);
    if (named === 'check') {
      setAsked(null);
      setRefused(programProblemsFromApi(result.failure.details?.fields ?? []));
      setAttempts((count) => count + 1);
    }
  }
  const close = () => {
    if (command.pending) return;
    setAsked(null);
    setProblem(null);
  };
  const turnsOn = asked?.kind === 'publish' && asked.draft.enabled && current?.enabled === false;
  const costLine =
    cost.state.kind === 'loading'
      ? tc('loading')
      : cost.state.kind === 'ready' && cost.state.check.cost !== null
        ? tc('total', {
            amount: formatMinor(cost.state.check.cost.totalMinor, currency, locale),
          })
        : tc('none');
  const reloadButton =
    problem === 'program-changed' ? (
      <Button variant="secondary" onClick={onReload}>
        {t('reload')}
      </Button>
    ) : null;

  return (
    <>
      <form
        ref={body}
        noValidate
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          ask(enabled);
        }}
      >
        <Card title={tp('title')}>
          {status}
          {current === null ? null : (
            <SwitchRow
              label={tp('switch')}
              help={tp('switch-help')}
              caption={tp('switch-caption')}
              checked={current.enabled}
              disabled={command.pending}
              onCheckedChange={(on) => (on ? ask(true) : setAsked({ kind: 'off' }))}
            />
          )}
        </Card>
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {SIDES.map((side) => (
            <SideCard
              key={side}
              side={side}
              value={form[side]}
              saved={current === null ? null : saved[side]}
              options={read.state === 'ready' ? read.body : null}
              optionsFailed={
                read.state === 'failed' || read.state === 'hidden'
                  ? { retry: () => void retry() }
                  : null
              }
              currency={currency}
              maxReward={most}
              errorOf={errorOf}
              onChange={changeSide(side)}
              onTouched={touch}
            />
          ))}
          <Card title={tf('limits')}>
            <SwitchRow
              label={tp('test.label')}
              help={tp(program.testModeOnly ? 'test.locked' : 'test.help')}
              checked={form.testMode}
              // A real version from before the ruling was withdrawn may still go back to test mode.
              disabled={program.testModeOnly && form.testMode}
              changed={form.testMode !== saved.testMode}
              onCheckedChange={(testMode) =>
                change({ testMode }, 'referrer.promotion', 'referee.promotion')
              }
            />
            <MoneyField
              label={tf('first-order', { currency })}
              help={tf('first-order-help')}
              {...text('minFirstOrder')}
            />
            <TextField
              label={tf('days')}
              help={tf('days-help', { most: limits.qualifyWithinDays })}
              inputMode="numeric"
              autoComplete="off"
              dir="ltr"
              maxLength={3}
              {...text('days')}
            />
            <TextField
              label={tf('friends')}
              help={tf('friends-help', { most: limits.maxRewardedPerReferrer })}
              inputMode="numeric"
              autoComplete="off"
              dir="ltr"
              maxLength={4}
              {...text('maxFriends')}
            />
            <MoneyField
              label={tf('budget', { currency })}
              help={tf('budget-help')}
              {...text('budget')}
            />
          </Card>
          <CostCheckCard state={cost.state} currency={currency} onRetry={cost.retry} />
        </div>
        {problem === null || asked !== null ? null : (
          <Banner tone="critical">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{t(`problem.${problem}`)}</span>
              {reloadButton}
            </div>
          </Banner>
        )}
        <FormSaveBar
          dirty={dirty}
          saving={command.pending}
          saveLabel={tp(current === null ? 'publish-first' : 'publish')}
          note={tp('applies')}
          {...(current === null ? { emptySummary: tp('first-summary') } : {})}
          onDiscard={() => {
            setForm(saved);
            setTouched(new Set());
            setAttempts(0);
            setRefused({});
            if (overtaken) onReload();
            else setProblem(null);
          }}
        />
        {guard}
        {asked?.kind === 'publish' ? (
          <Dialog
            open
            size="form"
            title={tp(
              turnsOn
                ? 'dialog.title-turn-on'
                : asked.draft.enabled
                  ? 'dialog.title-on'
                  : 'dialog.title-off',
            )}
            onClose={close}
            actions={
              <>
                <Button variant="secondary" disabled={command.pending} onClick={close}>
                  {tp('dialog.cancel')}
                </Button>
                {reloadButton ?? (
                  <Button
                    loading={command.pending}
                    disabled={!(cost.state.kind === 'ready' && cost.state.check.cost !== null)}
                    onClick={() => void run()}
                  >
                    {tp('dialog.publish')}
                  </Button>
                )}
              </>
            }
          >
            <div className="flex flex-col gap-3">
              {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
              <ProgramBadges {...asked.draft} />
              <TermsSummary terms={asked.draft} currency={currency} nameOf={nameOf} />
              {cost.state.kind === 'failed' ? (
                <LoadError message={tc('failed')} retryLabel={tl('retry')} onRetry={cost.retry} />
              ) : Object.keys(found).length > 0 ? (
                <Banner tone="critical">{t('problem.check')}</Banner>
              ) : (
                <p className="font-medium">{costLine}</p>
              )}
              {turnsOn && dirty ? <p>{tp('dialog.with-changes')}</p> : null}
              {leavesTestMode(current, asked.draft) ? (
                <Banner tone="attention">{tp('dialog.leaves-test')}</Banner>
              ) : null}
              {asked.draft.testMode ? <p>{tp('dialog.test')}</p> : null}
              <p>{tp('applies')}</p>
              <p className="text-sm text-fg-muted">{tp('dialog.code')}</p>
            </div>
          </Dialog>
        ) : null}
        <ConfirmAction
          open={asked?.kind === 'off'}
          level={2}
          title={tp('off.title')}
          body={tp('off.body')}
          rowName={t('title')}
          confirmLabel={tp('off.action')}
          cancelLabel={tp('off.keep')}
          pending={command.pending}
          error={problem === null ? null : t(`problem.${problem}`)}
          onConfirm={() => void run()}
          onCancel={close}
        />
      </form>
      {history(nameOf)}
    </>
  );
}
