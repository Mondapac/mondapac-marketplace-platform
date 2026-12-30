'use client';

import {
  Banner,
  Button,
  Card,
  ConfirmAction,
  PageHeader,
  Tabs,
  TextField,
  tabIdOf,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useLayoutEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useCouponCommand } from '../coupons/coupon-commands.ts';
import { FormSaveBar, useEditorLeaveGuard } from '../shared/form-save-bar.tsx';
import { dayInZone, formatInstantInZone } from '../shared/format.ts';
import { isOutdated, pointsProblemOf, type PointsProblem } from './commands.ts';
import { ActivitiesCard } from './activities-card.tsx';
import { CostCard } from './cost-card.tsx';
import { HistoryPanel } from './history-panel.tsx';
import { PointsSections } from './points-sections.tsx';
import { LiabilityBanner } from './report/liability-banner.tsx';
import type { PointsLiability } from './report/types.ts';
import { NameCard } from './name-card.tsx';
import {
  inOrder,
  isSameForm,
  pointsFormOf,
  problemsOf,
  readPointsForm,
  withoutProblems,
  type PointsForm,
  type Problems,
} from './program-form.ts';
import { ProgramLimits } from './program-limits.tsx';
import { PublishDialog } from './publish-dialog.tsx';
import { RateTable } from './rate-table.tsx';
import { RewardList } from './reward-list.tsx';
import { ShopPriceCard } from './shop-price-card.tsx';
import { TryOrder } from './try-order.tsx';
import {
  POINTS_PROGRAM_PATH,
  POINTS_TABS,
  type PointsProgram,
  type PointsTab,
  type ProgramVersion,
  type ShopPointsPriceView,
} from './types.ts';
import { usePreview } from './use-preview.ts';
import { useProblemText } from './use-problem-text.ts';
import { LossList, ProgramSummary, useProgramWords } from './words.tsx';

const PANEL_ID = 'points-program-panel';

/**
 * Marketing › Points program (marketing plan PR 6.2): the points of a purchase by plan and order
 * amount, what buyers turn them into, and the name of the points. A publisher changes a draft of
 * the whole promise and publishes it with a two-step code; a viewer reads what is in force.
 */
export function PointsView({
  initialTab,
  initial,
  liability = null,
  shopPrice = null,
  permissionKeys = [],
  publisher,
  csrfToken,
  zone,
}: {
  readonly initialTab: PointsTab;
  readonly initial: PointsProgram;
  /** What is owed in points, for its warning; null when it could not be read. */
  readonly liability?: PointsLiability | null;
  /** What shops pay for extra points; null where shops cannot give any, or when it was not read. */
  readonly shopPrice?: ShopPointsPriceView | null;
  readonly permissionKeys?: readonly string[];
  readonly publisher: boolean;
  readonly csrfToken: string;
  /** The IANA zone the page shows its times in (ADR-0005). */
  readonly zone: string;
}) {
  const t = useTranslations('points-program');
  const locale = useLocale();
  const [program, setProgram] = useState(initial);
  // A new key after a publish or a reload: the form starts again from what is in force.
  const [round, setRound] = useState(0);
  const [history, setHistory] = useState(false);
  const words = useProgramWords(program.plans, program.currency);
  const { current, scheduled } = program;

  async function reload() {
    const result = await callApi<PointsProgram>('GET', POINTS_PROGRAM_PATH);
    if (result.ok) {
      setProgram(result.body);
      setRound((count) => count + 1);
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else toast.error(t(`problem.${pointsProblemOf(result.failure)}`));
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('title')} />
      <PointsSections active="program" permissionKeys={permissionKeys} />
      {liability === null ? null : <LiabilityBanner report={liability} link />}
      {program.enabled && program.taxConfirmed ? null : (
        <Banner tone="info">
          {t(program.taxConfirmed ? 'off' : 'tax')}
          {publisher ? ` ${t('may-publish')}` : ''}
        </Banner>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <NameCard
          name={program.name}
          publisher={publisher}
          csrfToken={csrfToken}
          onChanged={(name) => setProgram((now) => ({ ...now, name }))}
          onReload={() => void reload()}
        />
        <Card title={t('status.title')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-fg-muted">
              {current === null
                ? t('status.never')
                : t('status.version', {
                    version: current.version,
                    when: formatInstantInZone(current.startsAt, locale, zone),
                  })}
            </p>
            {program.lastVersion === 0 ? null : (
              <Button variant="secondary" onClick={() => setHistory(true)}>
                {t('history.open')}
              </Button>
            )}
          </div>
        </Card>
        {shopPrice === null ? null : (
          <div className="lg:col-span-2">
            <ShopPriceCard initial={shopPrice} publisher={publisher} csrfToken={csrfToken} />
          </div>
        )}
      </div>
      {scheduled === null ? null : (
        <ScheduledChange
          scheduled={scheduled}
          program={program}
          publisher={publisher}
          csrfToken={csrfToken}
          onChanged={() => void reload()}
        />
      )}
      {publisher && scheduled === null ? (
        <ProgramEditor
          key={round}
          initialTab={initialTab}
          program={program}
          csrfToken={csrfToken}
          onPublished={() => void reload()}
        />
      ) : current === null ? null : (
        <Card title={t('status.now')}>
          <ProgramSummary terms={current} words={words} />
        </Card>
      )}
      <ProgramLimits publisher={publisher} csrfToken={csrfToken} />
      {history ? (
        <HistoryPanel
          inForce={current?.version ?? null}
          waiting={scheduled?.version ?? null}
          words={words}
          zone={zone}
          onClose={() => setHistory(false)}
        />
      ) : null}
    </div>
  );
}

/** The one change that waits to start: nothing else can be published until it does. */
function ScheduledChange({
  scheduled,
  program,
  publisher,
  csrfToken,
  onChanged,
}: {
  readonly scheduled: NonNullable<PointsProgram['scheduled']>;
  readonly program: PointsProgram;
  readonly publisher: boolean;
  readonly csrfToken: string;
  readonly onChanged: () => void;
}) {
  const t = useTranslations('points-program.scheduled');
  const tp = useTranslations('points-program');
  const locale = useLocale();
  const words = useProgramWords(program.plans, program.currency);
  const command = useCouponCommand(csrfToken);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<PointsProblem | null>(null);
  // A version starts at the first moment of a day of the Market.
  const day = dayInZone(scheduled.startsAt, locale, program.timeZone);

  async function cancel() {
    setProblem(null);
    const result = await command.run<ProgramVersion>(`${POINTS_PROGRAM_PATH}/cancel`, {
      version: scheduled.version,
    });
    if (result.kind === 'silent') return;
    if (result.kind === 'failed') {
      const named = pointsProblemOf(result.failure);
      if (!isOutdated(named)) {
        setProblem(named);
        return;
      }
      toast.error(tp(`problem.${named}`));
    } else toast.success(t('done'));
    setAsking(false);
    onChanged();
  }

  return (
    <Card title={t('title', { day })}>
      {scheduled.losses.length === 0 ? null : (
        <div className="flex flex-col gap-2">
          <p>{t('losses')}</p>
          <LossList
            losses={scheduled.losses}
            before={program.current?.rewards ?? []}
            after={scheduled.rewards}
            words={words}
          />
        </div>
      )}
      <ProgramSummary terms={scheduled} words={words} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">{t('one')}</p>
        {publisher ? (
          <Button variant="secondary" onClick={() => setAsking(true)}>
            {t('cancel')}
          </Button>
        ) : null}
      </div>
      <ConfirmAction
        open={asking}
        level={2}
        title={t('ask', { day })}
        body={t(scheduled.worse ? 'ask-worse' : 'ask-body')}
        rowName={t('title', { day })}
        confirmLabel={t('cancel')}
        cancelLabel={t('keep')}
        stepUpNote={tp('publish.code')}
        pending={command.pending}
        error={problem === null ? null : tp(`problem.${problem}`)}
        onConfirm={() => void cancel()}
        onCancel={() => {
          if (command.pending) return;
          setAsking(false);
          setProblem(null);
        }}
      />
    </Card>
  );
}

function ProgramEditor({
  initialTab,
  program,
  csrfToken,
  onPublished,
}: {
  readonly initialTab: PointsTab;
  readonly program: PointsProgram;
  readonly csrfToken: string;
  /** Published, or out of date: read again. */
  readonly onPublished: () => void;
}) {
  const t = useTranslations('points-program');
  const locale = useLocale();
  const command = useCouponCommand(csrfToken);
  const textOf = useProblemText(program);
  const { current, currency, name, plans } = program;
  const words = useProgramWords(plans, currency);
  const [saved] = useState(() => pointsFormOf(program, current));
  const [form, setForm] = useState<PointsForm>(saved);
  const [tab, setTab] = useState<PointsTab>(initialTab);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [attempts, setAttempts] = useState(0);
  /** What a publish was refused for, kept until its part is edited. */
  const [refused, setRefused] = useState<Problems>({});
  const [problem, setProblem] = useState<PointsProblem | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const body = useRef<HTMLFormElement>(null);

  const answer = readPointsForm(form, currency);
  const draft = answer.ok ? answer.draft : null;
  const { state, retry } = usePreview(draft, csrfToken);
  const found = state.kind === 'ready' ? problemsOf(state.preview.fields) : {};
  const local: Problems = answer.ok ? {} : answer.problems;
  // The costs before the last change stay while the new ones are worked out, unless rows came or went.
  const shown =
    state.kind === 'ready' ? state.preview : state.kind === 'loading' ? state.last : null;
  const cost =
    shown?.cost?.rows.length === draft?.rates.filter(({ on }) => on).length
      ? (shown?.cost ?? null)
      : null;
  const dirty = !isSameForm(form, saved);
  const guard = useEditorLeaveGuard(dirty, t('title'));

  // After a review that failed, the first wrong field takes the focus.
  useLayoutEffect(() => {
    if (attempts === 0) return;
    // After the closing dialog has given the focus back, which waits for the same kind of task.
    const timer = setTimeout(
      () =>
        body.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-wrong]')?.focus(),
      0,
    );
    return () => clearTimeout(timer);
  }, [attempts]);

  const api = { ...found, ...refused };
  /** A field of a range by the range's key: its place changes when others come and go. */
  const placeOf = (path: string, ranges = form.ranges) =>
    path.replace(/^rates\.(\d+)\./, (_, at) => `range ${ranges[Number(at)]?.key}.`);
  const errorOf = (path: string): string | undefined => {
    const code = (touched.has(placeOf(path)) ? local[path] : undefined) ?? api[path];
    return code === undefined ? undefined : textOf(path, code);
  };
  const touch = (...paths: string[]) =>
    setTouched((now) => new Set([...now, ...paths.map((path) => placeOf(path))]));
  function change(patch: Partial<PointsForm>, ...parts: string[]) {
    setForm((now) => ({ ...now, ...patch }));
    setProblem(null);
    setRefused((now) => parts.reduce(withoutProblems, now));
  }
  const show = (next: PointsTab) => {
    setTab(next);
    const url = new URL(window.location.href);
    if (next === 'earning') url.searchParams.delete('tab');
    else url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url);
  };

  /** Goes to the part that is wrong. */
  function point(problems: Problems, ranges = form.ranges) {
    const paths = Object.keys(problems);
    if (paths.length > 0) {
      show(paths.every((path) => path.startsWith('rewards')) ? 'rewards' : 'earning');
    }
    setTouched((now) => new Set([...now, ...paths.map((path) => placeOf(path, ranges))]));
    setProblem('check');
    setAttempts((count) => count + 1);
  }
  function review() {
    // The click that asks for the review can come before the table has put its rows in order.
    const ranges = inOrder(form.ranges, currency);
    const ordered = readPointsForm({ ...form, ranges }, currency);
    if (ranges !== form.ranges) change({ ranges }, 'rates');
    if (!ordered.ok) return point(ordered.problems, ranges);
    if (Object.keys(api).length > 0) return point(api);
    if (name === null) return setProblem('name-missing');
    setProblem(null);
    setReviewing(true);
  }
  async function publish(startsOn: string | null) {
    if (draft === null) return;
    setProblem(null);
    setRefused({});
    const result = await command.run<ProgramVersion>(`${POINTS_PROGRAM_PATH}/publish`, {
      ...draft,
      startsOn,
      expectedVersion: program.lastVersion,
    });
    if (result.kind === 'silent') return;
    if (result.kind === 'done') {
      setReviewing(false);
      toast.success(
        startsOn === null
          ? t('publish.done')
          : t('publish.done-later', {
              day: dayInZone(result.body.startsAt, locale, program.timeZone),
            }),
      );
      onPublished();
      return;
    }
    const named = pointsProblemOf(result.failure);
    if (named !== 'check') {
      setProblem(named);
      return;
    }
    const problems = problemsOf(result.failure.details?.fields ?? []);
    setRefused(problems);
    // The day is in the dialog; everything else is on the page.
    if (problems.startsOn === undefined) {
      setReviewing(false);
      point(problems);
    }
  }
  const close = () => {
    if (command.pending) return;
    setReviewing(false);
    setProblem(null);
    setRefused((now) => withoutProblems(now, 'startsOn'));
  };
  const wrongIn = (one: PointsTab): number =>
    Object.keys(api)
      .concat(Object.keys(local).filter((path) => touched.has(placeOf(path))))
      .filter((path) => path.startsWith('rewards') === (one === 'rewards')).length;
  const other: PointsTab = tab === 'earning' ? 'rewards' : 'earning';
  const reloadButton = isOutdated(problem) ? (
    <Button onClick={onPublished}>{t('reload')}</Button>
  ) : null;

  return (
    <form
      ref={body}
      noValidate
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        review();
      }}
    >
      <Tabs
        label={t('tabs')}
        items={POINTS_TABS.map((id) => ({
          id,
          label: t(`tab.${id}`),
          help: t(`tab.${id}`),
          ...(wrongIn(id) === 0
            ? {}
            : {
                mark: { kind: 'errors' as const, count: wrongIn(id) },
                srHint: t('tab-errors', { count: wrongIn(id) }),
              }),
        }))}
        activeId={tab}
        onSelect={(next) => show(POINTS_TABS.find((one) => one === next) ?? 'earning')}
        panelId={PANEL_ID}
      />
      <div
        id={PANEL_ID}
        role="tabpanel"
        aria-labelledby={tabIdOf(PANEL_ID, tab)}
        className="flex flex-col gap-4"
      >
        {tab === 'earning' ? (
          <>
            <RateTable
              ranges={form.ranges}
              plans={plans}
              currency={currency}
              cost={cost}
              stale={state.kind === 'loading'}
              words={words}
              errorOf={errorOf}
              onChange={(ranges, ...paths) => {
                change({ ranges }, 'rates', ...paths);
                // A later range can get the key of one that was removed, but not its marks.
                const keys = ranges.map(({ key }) => `range ${key}.`);
                setTouched(
                  (now) =>
                    new Set(
                      [...now].filter(
                        (place) =>
                          !place.startsWith('range ') || keys.some((key) => place.startsWith(key)),
                      ),
                    ),
                );
              }}
              onTouched={touch}
            />
            <ActivitiesCard
              form={form.activities}
              given={program.activitiesGiven}
              words={words}
              errorOf={errorOf}
              onChange={(activities) => change({ activities }, 'activities')}
              onTouched={touch}
            />
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <TryOrder draft={draft} plans={plans} currency={currency} words={words} />
              <Card title={t('life.title')}>
                <TextField
                  label={t('life.label')}
                  help={t('life.help')}
                  inputMode="numeric"
                  autoComplete="off"
                  dir="ltr"
                  maxLength={2}
                  value={form.expiryMonths}
                  error={errorOf('expiryMonths')}
                  onBlur={() => touch('expiryMonths')}
                  onChange={(event) => change({ expiryMonths: event.target.value }, 'expiryMonths')}
                />
              </Card>
            </div>
          </>
        ) : (
          <RewardList
            items={form.rewards}
            program={program}
            problems={api}
            words={words}
            onChange={(rewards) => change({ rewards }, 'rewards', 'rates')}
          />
        )}
        <CostCard
          state={state}
          words={words}
          elsewhere={wrongIn(tab) === 0 && wrongIn(other) > 0 ? t(`tab.${other}`) : null}
          onRetry={retry}
        />
      </div>
      {problem === null || reviewing ? null : (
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
        saveLabel={t('review')}
        note={
          program.limits.lossNoticeOn
            ? t('applies', { days: program.noticeDays })
            : t('applies-better')
        }
        {...(current === null ? { emptySummary: t('first-summary') } : {})}
        onDiscard={() => {
          setForm(saved);
          setTouched(new Set());
          setAttempts(0);
          setRefused({});
          setProblem(null);
        }}
      />
      {guard}
      {reviewing && draft !== null ? (
        <PublishDialog
          draft={draft}
          program={program}
          preview={state}
          words={words}
          pending={command.pending}
          problem={problem}
          startProblem={refused.startsOn ?? null}
          reload={reloadButton}
          onRetry={retry}
          onPublish={(startsOn) => void publish(startsOn)}
          onClose={close}
        />
      ) : null}
    </form>
  );
}
