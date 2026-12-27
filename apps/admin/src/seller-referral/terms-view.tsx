'use client';

import { Banner, Button, Card, Dialog, LoadError, SwitchRow, TextField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { percentOf } from '../commission/types.ts';
import { useCouponCommand } from '../coupons/coupon-commands.ts';
import { useCostCheck } from '../referrals/use-cost-check.ts';
import { FormSaveBar, useEditorLeaveGuard } from '../shared/form-save-bar.tsx';
import { formatInstantInZone } from '../shared/format.ts';
import { MoneyField } from '../wallet/money-field.tsx';
import { exampleAmount } from '../wallet/money.ts';
import { sellerReferralProblemOf, type SellerReferralProblem } from './commands.ts';
import { CostWarnings, SellerCostCard, useCostTotal } from './cost-card.tsx';
import { SellerTermsHistory } from './history-panel.tsx';
import { RewardCard } from './reward-card.tsx';
import {
  isSameTerms,
  readTermsForm,
  termsFormOf,
  termsProblemsFromApi,
  type PartyForm,
  type TermsField,
  type TermsForm,
  type TermsProblems,
} from './terms-form.ts';
import {
  LIMITS,
  PARTIES,
  TERMS_PATH,
  type Party,
  type SellerCostCheck,
  type SellerProgram,
  type SellerTerms,
  type SellerTermsDraft,
} from './types.ts';
import { OpenBadge, SellerTermsSummary } from './words.tsx';

/**
 * The Rewards tab (marketing plan PR 3.7): whether shops may invite shops, the goal of the new shop,
 * what both get, and what one referral can cost. A viewer, or a Market where the program is off,
 * reads the published version; a manager changes a draft and publishes it with a two-step code.
 */
export function SellerTermsView({
  initial,
  manager,
  csrfToken,
  zone,
}: {
  readonly initial: SellerProgram;
  readonly manager: boolean;
  readonly csrfToken: string;
  /** The IANA zone the page shows its times in (ADR-0005). */
  readonly zone: string;
}) {
  const t = useTranslations('seller-referral');
  const tp = useTranslations('seller-referral.program');
  const locale = useLocale();
  const [program, setProgram] = useState(initial);
  // A new key after a publish or a reload: the form starts again from what is published.
  const [round, setRound] = useState(0);
  const [history, setHistory] = useState(false);
  const { currency, enabled, versions } = program;
  const current = versions[0];

  const replace = (next: SellerProgram) => {
    setProgram(next);
    setRound((count) => count + 1);
  };
  async function reload() {
    const result = await callApi<SellerProgram>('GET', TERMS_PATH);
    if (result.ok) replace(result.body);
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    else toast.error(t(`problem.${sellerReferralProblemOf(result.failure)}`));
  }

  const status = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-col items-start gap-1">
        {current === undefined ? null : <OpenBadge open={enabled && current.open} />}
        <p className="text-sm text-fg-muted">
          {current === undefined
            ? tp('never')
            : tp('version', {
                version: current.version,
                when: formatInstantInZone(current.publishedAt, locale, zone),
              })}
        </p>
      </div>
      {current === undefined ? null : (
        <Button variant="secondary" onClick={() => setHistory(true)}>
          {t('history.open')}
        </Button>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {!enabled ? (
        <Banner tone="info">{tp('off-in-market')}</Banner>
      ) : program.rewardsAllowed ? null : (
        <Banner tone="attention">{tp('rewards-wait')}</Banner>
      )}
      {manager && enabled ? (
        <TermsEditor
          key={round}
          program={program}
          status={status}
          csrfToken={csrfToken}
          onPublished={(terms) => replace({ ...program, versions: [terms, ...versions] })}
          onReload={() => void reload()}
        />
      ) : (
        <Card title={tp('title')}>
          {status}
          {current === undefined ? null : (
            <SellerTermsSummary terms={current} currency={currency} />
          )}
        </Card>
      )}
      {history ? (
        <SellerTermsHistory program={program} zone={zone} onClose={() => setHistory(false)} />
      ) : null}
    </div>
  );
}

function TermsEditor({
  program,
  status,
  csrfToken,
  onPublished,
  onReload,
}: {
  readonly program: SellerProgram;
  readonly status: ReactNode;
  readonly csrfToken: string;
  readonly onPublished: (terms: SellerTerms) => void;
  readonly onReload: () => void;
}) {
  const t = useTranslations('seller-referral');
  const tp = useTranslations('seller-referral.program');
  const tf = useTranslations('seller-referral.form');
  const tc = useTranslations('seller-referral.cost');
  const tl = useTranslations('load');
  const locale = useLocale();
  const command = useCouponCommand(csrfToken);
  const { currency, maxRateBps, versions } = program;
  const current = versions[0];
  const [saved] = useState(() => termsFormOf(program));
  const [form, setForm] = useState<TermsForm>(saved);
  const [touched, setTouched] = useState<ReadonlySet<TermsField>>(new Set());
  const [attempts, setAttempts] = useState(0);
  /** What the API refused, kept until its field is edited. */
  const [refused, setRefused] = useState<TermsProblems>({});
  const [problem, setProblem] = useState<SellerReferralProblem | null>(null);
  const [asked, setAsked] = useState<SellerTermsDraft | null>(null);
  const body = useRef<HTMLFormElement>(null);

  const answer = readTermsForm(form, program);
  const local: TermsProblems = answer.ok ? {} : answer.problems;
  const cost = useCostCheck<SellerCostCheck>(
    `${TERMS_PATH}/preview`,
    answer.ok ? answer.draft : null,
    csrfToken,
  );
  const total = useCostTotal();
  const check = cost.state.kind === 'ready' ? cost.state.check : null;
  const dirty = !isSameTerms(form, saved);
  const guard = useEditorLeaveGuard(dirty, t('title'));
  const normalRate = maxRateBps === null ? null : percentOf(maxRateBps, locale);

  // After a publish that failed, the first wrong field takes the focus.
  useEffect(() => {
    if (attempts > 0) body.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempts]);

  function change(patch: Partial<TermsForm>, ...fields: readonly TermsField[]) {
    setForm((now) => ({ ...now, ...patch }));
    setProblem((now) => (now === 'check' ? null : now));
    setRefused((now) => {
      const rest = { ...now };
      for (const field of fields) delete rest[field];
      return rest;
    });
  }
  const changeParty =
    (party: Party) =>
    (patch: Partial<PartyForm>, ...fields: TermsField[]) =>
      change({ [party]: { ...form[party], ...patch } }, ...fields);
  const touch = (field: TermsField) => setTouched((now) => new Set(now).add(field));
  const errorOf = (field: TermsField): string | undefined => {
    const code = refused[field] ?? (attempts > 0 || touched.has(field) ? local[field] : undefined);
    return code === undefined
      ? undefined
      : tf(`error.${code}`, { example: exampleAmount(currency), rate: normalRate ?? '' });
  };
  const text = (field: 'goal' | 'goalDays' | 'yearlyLimit') => ({
    value: form[field],
    error: errorOf(field),
    onBlur: () => touch(field),
    onChange: (event: { target: { value: string } }) =>
      change({ [field]: event.target.value }, field),
  });

  function ask() {
    if (!answer.ok) {
      setProblem('check');
      setAttempts((count) => count + 1);
      return;
    }
    setProblem(null);
    setAsked(answer.draft);
  }
  async function publish() {
    if (asked === null) return;
    setProblem(null);
    const result = await command.run<SellerTerms>(TERMS_PATH, {
      ...asked,
      expectedVersion: current?.version ?? 0,
    });
    if (result.kind === 'silent') return;
    if (result.kind === 'done') {
      setAsked(null);
      toast.success(tp('done', { version: result.body.version }));
      onPublished(result.body);
      return;
    }
    const named = sellerReferralProblemOf(result.failure);
    setProblem(named);
    if (named === 'check') {
      setAsked(null);
      setRefused(termsProblemsFromApi(result.failure.details?.fields ?? []));
      setAttempts((count) => count + 1);
    }
  }
  const close = () => {
    if (command.pending) return;
    setAsked(null);
    setProblem(null);
  };
  const words = problem === null ? null : t(`problem.${problem}`);

  return (
    <form
      ref={body}
      noValidate
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        ask();
      }}
    >
      <Card title={tp('title')}>
        {status}
        <SwitchRow
          label={tp('switch')}
          help={tp('switch-help')}
          checked={form.open}
          changed={current !== undefined && form.open !== saved.open}
          onCheckedChange={(open) => change({ open })}
        />
      </Card>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {PARTIES.map((party) => (
          <RewardCard
            key={party}
            party={party}
            value={form[party]}
            saved={current === undefined ? null : saved[party]}
            start={party === 'shop' ? form.start : null}
            currency={currency}
            normalRate={normalRate}
            errorOf={errorOf}
            onChange={changeParty(party)}
            onStart={(start) => change({ start })}
            onTouched={touch}
          />
        ))}
        <Card title={tf('goal.title')}>
          <p className="text-sm text-fg-muted">{tf('goal.help')}</p>
          <MoneyField
            label={tf('goal.amount', { currency })}
            help={tf('goal.amount-help')}
            {...text('goal')}
          />
          <TextField
            label={tf('goal.days')}
            help={tf('goal.days-help', { least: LIMITS.goalDays[0], most: LIMITS.goalDays[1] })}
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            maxLength={3}
            {...text('goalDays')}
          />
          <TextField
            label={tf('goal.yearly')}
            help={tf('goal.yearly-help')}
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            maxLength={3}
            {...text('yearlyLimit')}
          />
        </Card>
        <SellerCostCard state={cost.state} onRetry={cost.retry} />
      </div>
      {words === null || asked !== null ? null : <Banner tone="critical">{words}</Banner>}
      <FormSaveBar
        dirty={dirty}
        saving={command.pending}
        saveLabel={tp(current === undefined ? 'publish-first' : 'publish')}
        note={tp('applies')}
        {...(current === undefined ? { emptySummary: tp('first-summary') } : {})}
        onDiscard={() => {
          setForm(saved);
          setTouched(new Set());
          setAttempts(0);
          setRefused({});
          setProblem(null);
        }}
      />
      {guard}
      {asked === null ? null : (
        <Dialog
          open
          size="form"
          title={tp(asked.open ? 'dialog.title-on' : 'dialog.title-off')}
          onClose={close}
          actions={
            <>
              <Button variant="secondary" disabled={command.pending} onClick={close}>
                {tp('dialog.cancel')}
              </Button>
              {problem === 'changed' ? (
                <Button variant="secondary" onClick={onReload}>
                  {t('reload')}
                </Button>
              ) : (
                <Button
                  loading={command.pending}
                  disabled={check === null}
                  onClick={() => void publish()}
                >
                  {tp('dialog.publish')}
                </Button>
              )}
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {words === null ? null : <Banner tone="critical">{words}</Banner>}
            <SellerTermsSummary terms={asked} currency={currency} />
            {cost.state.kind === 'failed' ? (
              <LoadError message={tc('failed')} retryLabel={tl('retry')} onRetry={cost.retry} />
            ) : check === null ? (
              <p>{tc('loading')}</p>
            ) : (
              <>
                <p className="font-medium">{total(check)}</p>
                <CostWarnings check={check} />
                <p className="text-sm text-fg-muted">{tc('left-out')}</p>
              </>
            )}
            {asked.open ? null : <p>{tp('dialog.off')}</p>}
            <p>{tp('applies')}</p>
            <p className="text-sm text-fg-muted">{tp('dialog.code')}</p>
          </div>
        </Dialog>
      )}
    </form>
  );
}
