'use client';

import {
  Banner,
  SaveBar,
  SettingSwitch,
  SettingInput,
  SettingRow,
  SettingSelect,
  SettingsErrorSummary,
  SettingsPage,
  SettingsSection,
  toast,
  useConfirm,
  useLiveErrors,
  useSettingsForm,
  type FieldChange,
  type SaveResult,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import { listText } from '../shared/intl.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import {
  isNoteFailure,
  ReviewNoteField,
  trimmedNote,
  useSentForReview,
} from '../shared/review-note.tsx';
import {
  isHoursOrderFailure,
  isReminderFailure,
  isSpecialPeriodsFailure,
  isTargetFailure,
  orderAcceptanceProblemOf,
} from './errors.ts';
import {
  BUSINESS_CODE,
  BUSINESS_TARGET_CODE,
  BUSY_STEPS_BOUNDS,
  BUSY_STEPS_CODE,
  busyStepsValueOf,
  CLOSED_DAYS_CODE,
  CLOSES_CODE,
  DAYS_CODE,
  daysOf,
  daysValueOf,
  FAST_CODE,
  FAST_TARGET_CODE,
  GRACE_CODE,
  MODE_CODE,
  MODE_VALUES,
  NUMBER_BOUNDS,
  NUMBER_CODES,
  numberValueOf,
  OPENS_CODE,
  ORDER_ACCEPTANCE_PATH,
  orderAcceptanceAnswerOf,
  PAUSE_HOURS_CODE,
  PERIODS_CODE,
  PICKUP_DAYS_CODE,
  REMINDER_CODE,
  settingOf,
  SPECIAL_DAYS_CODE,
  SPECIAL_PERIODS_MAX,
  STORE_HOURS_CODE,
  TARGET_TIMES,
  timeValueOf,
  WEEKDAYS,
  type NumberCode,
  type TargetCode,
  type OrderAcceptanceAnswer,
  type OrderAcceptanceSetting,
} from './types.ts';

const P = 'order-acceptance-settings';
const CODES = [
  MODE_CODE,
  FAST_CODE,
  BUSINESS_CODE,
  FAST_TARGET_CODE,
  BUSINESS_TARGET_CODE,
  DAYS_CODE,
  OPENS_CODE,
  CLOSES_CODE,
  GRACE_CODE,
  REMINDER_CODE,
  STORE_HOURS_CODE,
  PAUSE_HOURS_CODE,
  BUSY_STEPS_CODE,
  CLOSED_DAYS_CODE,
  PICKUP_DAYS_CODE,
  PERIODS_CODE,
  SPECIAL_DAYS_CODE,
] as const;
type Code = (typeof CODES)[number];
type Draft = Readonly<Record<Code, string>>;
/**
 * The fields the page checks before a save; `hours` is the pair that must open before closing,
 * `over:<target>` a target longer than its acceptance time, and `special-periods` the special days
 * and the hours a day that are too many together.
 */
type Problem =
  | NumberCode
  | typeof DAYS_CODE
  | typeof OPENS_CODE
  | typeof CLOSES_CODE
  | 'hours'
  | 'reminder'
  | typeof BUSY_STEPS_CODE
  | 'special-periods'
  | `over:${TargetCode}`;
const TARGET_CODES = Object.keys(TARGET_TIMES) as readonly TargetCode[];

/** The busy minutes read "15, 30, 45" in the page and are stored without the spaces. */
const typedOf = (code: Code, value: string) =>
  code === BUSY_STEPS_CODE ? value.split(',').join(', ') : value;
/** The draft's value without the spaces that change nothing, to compare with a saved one. */
const plainOf = (code: Code, typed: string) =>
  code === BUSY_STEPS_CODE ? typed.replace(/\s*,\s*/g, ',').trim() : typed.trim();

const toDraft = (answer: OrderAcceptanceAnswer): Draft =>
  Object.fromEntries(
    CODES.map((code) => [code, typedOf(code, settingOf(answer, code).value)]),
  ) as Draft;
/** Changes with each setting's own version; the sum only tells the form that one moved. */
const versionOf = (answer: OrderAcceptanceAnswer) =>
  CODES.reduce((sum, code) => sum + settingOf(answer, code).version, 0);

async function reload(): Promise<OrderAcceptanceAnswer | null> {
  const fresh = await callApi<unknown>('GET', ORDER_ACCEPTANCE_PATH);
  return fresh.ok ? orderAcceptanceAnswerOf(fresh.body) : null;
}

const isNumberCode = (code: Code): code is NumberCode =>
  (NUMBER_CODES as readonly string[]).includes(code);

/** The draft's value as the API takes it, or null when it is not allowed. */
function sentValue(code: Code, typed: string): string | null {
  if (isNumberCode(code)) return numberValueOf(code, typed);
  if (code === OPENS_CODE || code === CLOSES_CODE) return timeValueOf(typed);
  if (code === DAYS_CODE) return daysValueOf(daysOf(typed));
  if (code === BUSY_STEPS_CODE) return busyStepsValueOf(typed);
  return typed;
}

/**
 * Settings › Orders › Order acceptance (seller accept flow, phase 2): whether sellers accept each
 * paid order by hand or it is accepted at payment, how long a seller has to answer, the business
 * hours those minutes count in, how long past its ready-by time an order may stay not ready, and
 * whether orders follow the stores' own opening hours, with the limits of those (ADR-0064).
 * One save writes every changed setting with the version the admin saw, all or nothing, after a
 * fresh two-step code; the answer drives the screen. A stale version keeps the draft and compares
 * it with what is saved now.
 */
export function OrderAcceptancePanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: OrderAcceptanceAnswer;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const locale = useLocale();
  const t = useTranslations();
  const chrome = useSettingsChrome();
  // Every change asks a fresh two-step code first (settings.order-acceptance.change).
  const guarded = useGuardedCall();
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const sentForReview = useSentForReview();
  const confirm = useConfirm();

  const dayName = (day: number) => t(`${P}.day.${day}`);
  const shown = (code: Code, value: string) => {
    if (code === MODE_CODE) return t(`${P}.${MODE_CODE}.option.${value}`);
    if (code === DAYS_CODE) {
      return listText([...daysOf(value)].map(dayName), locale) || t(`${P}.no-days`);
    }
    if (code === STORE_HOURS_CODE) return t(`${P}.${STORE_HOURS_CODE}.${value}`);
    return typedOf(code, value);
  };

  const form = useSettingsForm<OrderAcceptanceAnswer, Draft>({
    initial,
    toDraft,
    versionOf,
    reload,
    changes: (saved, draft): readonly FieldChange[] =>
      CODES.filter((code) => plainOf(code, draft[code]) !== settingOf(saved, code).value).map(
        (code) => ({
          key: code,
          label: t(`${P}.${code}.label`),
          saved: shown(code, settingOf(saved, code).value),
          yours: shown(code, plainOf(code, draft[code])),
        }),
      ),
  });
  // After a conflict the versions to send are those saved now.
  const baseline = form.theirs ?? form.saved;
  const differs = (answer: OrderAcceptanceAnswer, code: Code) =>
    plainOf(code, form.draft[code]) !== settingOf(answer, code).value;
  const moved = (code: Code) => differs(baseline, code);
  /** An older API does not know the stores' own hours: the section then stays away. */
  const hasStoreHours = form.saved.settings.some((row) => row.code === STORE_HOURS_CODE);
  const opens = timeValueOf(form.draft[OPENS_CODE]);
  const closes = timeValueOf(form.draft[CLOSES_CODE]);
  // The reminder must be shorter than both acceptance times, as the API checks (0 is off).
  const numberIn = (code: NumberCode) => {
    const value = numberValueOf(code, form.draft[code]);
    return value === null ? null : Number(value);
  };
  const reminderMinutes = numberIn(REMINDER_CODE);
  const fastMinutes = numberIn(FAST_CODE);
  const businessMinutes = numberIn(BUSINESS_CODE);
  const reminderTooLong =
    (moved(REMINDER_CODE) || moved(FAST_CODE) || moved(BUSINESS_CODE)) &&
    reminderMinutes !== null &&
    fastMinutes !== null &&
    businessMinutes !== null &&
    reminderMinutes > 0 &&
    reminderMinutes >= Math.min(fastMinutes, businessMinutes);
  const periodsPerDay = numberIn(PERIODS_CODE);
  const specialDays = numberIn(SPECIAL_DAYS_CODE);
  const failing: readonly Problem[] = [
    ...NUMBER_CODES.filter((code) => moved(code) && numberValueOf(code, form.draft[code]) === null),
    ...(moved(DAYS_CODE) && daysValueOf(daysOf(form.draft[DAYS_CODE])) === null
      ? ([DAYS_CODE] as const)
      : []),
    ...(moved(OPENS_CODE) && opens === null ? ([OPENS_CODE] as const) : []),
    ...(moved(CLOSES_CODE) && closes === null ? ([CLOSES_CODE] as const) : []),
    ...((moved(OPENS_CODE) || moved(CLOSES_CODE)) &&
    opens !== null &&
    closes !== null &&
    opens >= closes
      ? (['hours'] as const)
      : []),
    ...(reminderTooLong ? (['reminder'] as const) : []),
    ...(moved(BUSY_STEPS_CODE) && busyStepsValueOf(form.draft[BUSY_STEPS_CODE]) === null
      ? ([BUSY_STEPS_CODE] as const)
      : []),
    ...((moved(PERIODS_CODE) || moved(SPECIAL_DAYS_CODE)) &&
    periodsPerDay !== null &&
    specialDays !== null &&
    periodsPerDay * specialDays > SPECIAL_PERIODS_MAX
      ? (['special-periods'] as const)
      : []),
    ...TARGET_CODES.flatMap((target): readonly Problem[] => {
      const time = TARGET_TIMES[target];
      if (!moved(target) && !moved(time)) return [];
      const targetValue = numberValueOf(target, form.draft[target]);
      const timeValue = numberValueOf(time, form.draft[time]);
      return targetValue !== null && timeValue !== null && Number(targetValue) > Number(timeValue)
        ? [`over:${target}`]
        : [];
    }),
  ];
  const live = useLiveErrors<Problem>(failing);
  const count = canManage ? form.count : 0;
  const reviewed = CODES.some((code) => settingOf(form.saved, code).review?.reviewed === true);

  const setValue = (code: Code, value: string) =>
    form.setDraft((current) => ({ ...current, [code]: value }));

  function toggleDay(day: number, on: boolean) {
    const days = new Set(daysOf(form.draft[DAYS_CODE]));
    if (on) days.add(day);
    else days.delete(day);
    // Kept as the API stores it; an empty list stays empty so the page can say so.
    setValue(DAYS_CODE, WEEKDAYS.filter((candidate) => days.has(candidate)).join(','));
    live.touch(DAYS_CODE);
  }

  function discard() {
    form.discard();
    live.reset();
    setProblem(null);
    setNote('');
    setNoteError(null);
  }

  function save() {
    setProblem(null);
    if (failing.length > 0) {
      live.attempt();
      return;
    }
    const sent = reviewed ? trimmedNote(note) : null;
    if (reviewed && sent === null) {
      setNoteError('required');
      return;
    }
    setNoteError(null);
    // Switching the stores' own hours on changes every store's orders at once: it asks first.
    if (!moved(STORE_HOURS_CODE) || form.draft[STORE_HOURS_CODE] !== 'on') {
      void send(sent);
      return;
    }
    confirm.ask({
      title: t(`${P}.turn-on.title`),
      body: (
        <div className="flex flex-col gap-3">
          <p className="m-0">{t(`${P}.turn-on.effect`)}</p>
          <p className="m-0">{t(`${P}.turn-on.before`)}</p>
          <ul className="m-0 flex list-disc flex-col gap-1 ps-5">
            {(['servers', 'open-items', 'tried'] as const).map((step) => (
              <li key={step}>{t(`${P}.turn-on.${step}`)}</li>
            ))}
          </ul>
        </div>
      ),
      confirmLabel: t(`${P}.turn-on.confirm`),
      cancelLabel: t(`${P}.turn-on.cancel`),
      onConfirm: () => void send(sent),
    });
  }

  async function send(sent: string | null) {
    const result = await form.run(async (): Promise<SaveResult<OrderAcceptanceAnswer>> => {
      const latest = form.theirs ?? form.saved;
      const changes = CODES.flatMap((code) => {
        const value = sentValue(code, form.draft[code]);
        const row = settingOf(latest, code);
        return value === null || value === row.value
          ? []
          : [{ code, value, expectedVersion: row.version }];
      });
      const answer = await guarded<{
        settings: readonly (OrderAcceptanceSetting & { request?: unknown })[];
      }>(
        'PUT',
        ORDER_ACCEPTANCE_PATH,
        { changes, ...(sent === null ? {} : { note: sent }) },
        csrfToken,
      );
      if (answer.ok) {
        const changed = answer.body.settings.map(({ request, ...row }) => {
          sentForReview({ request });
          return row;
        });
        const codes = new Set(changed.map((row) => row.code));
        const rest = latest.settings.filter((row) => !codes.has(row.code));
        return { status: 'saved', saved: { settings: [...rest, ...changed] } };
      }
      if (isStepUpCancelled(answer)) return { status: 'failed' };
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      else if (isNoteFailure(answer.failure)) setNoteError('rejected');
      else if (isHoursOrderFailure(answer.failure)) setProblem('hours');
      else if (isReminderFailure(answer.failure)) setProblem('reminder');
      else if (isTargetFailure(answer.failure)) setProblem('target');
      else if (isSpecialPeriodsFailure(answer.failure)) setProblem('special-periods');
      else if (orderAcceptanceProblemOf(answer.failure) === 'conflict') {
        return { status: 'conflict' };
      } else setProblem(orderAcceptanceProblemOf(answer.failure));
      return { status: 'failed' };
    });
    if (result.status === 'saved') {
      setNote('');
      live.reset();
      toast.success(t(`${P}.saved`));
    } else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  const errorOf = (key: Problem): string | undefined => {
    if (!live.has(key)) return undefined;
    if (key === DAYS_CODE) return t(`${P}.error.no-days`);
    if (key === OPENS_CODE || key === CLOSES_CODE) return t(`${P}.error.time`);
    if (key === 'hours') return t(`${P}.error.hours`);
    if (key === 'reminder') return t(`${P}.error.reminder`);
    if (key === 'special-periods') return t(`${P}.error.special-periods`);
    if (key === BUSY_STEPS_CODE) return t(`${P}.error.busy-steps`, BUSY_STEPS_BOUNDS);
    if (key.startsWith('over:')) return t(`${P}.error.target`);
    return t(`${P}.invalid-number`, NUMBER_BOUNDS[key as NumberCode]);
  };
  /** The row an error belongs to (the hours pair on the closing time, an overlong target on itself). */
  const rowOf = (key: Problem): Code => {
    if (key === 'hours') return CLOSES_CODE;
    if (key === 'reminder') return REMINDER_CODE;
    if (key === 'special-periods') return SPECIAL_DAYS_CODE;
    if (key.startsWith('over:')) return key.slice('over:'.length) as TargetCode;
    return key as Code;
  };
  /** A number row shows its bounds error, or for a target the error of being too long. */
  const numberErrorOf = (code: NumberCode): string | undefined =>
    errorOf(code) ??
    ((TARGET_CODES as readonly string[]).includes(code)
      ? errorOf(`over:${code as TargetCode}`)
      : undefined) ??
    (code === REMINDER_CODE ? errorOf('reminder') : undefined) ??
    (code === SPECIAL_DAYS_CODE ? errorOf('special-periods') : undefined);

  const banners = [
    canManage ? null : (
      <Banner key="read-only" tone="info">
        {t(`${P}.read-only`)}
      </Banner>
    ),
    live.shown.length === 0 ? null : (
      <SettingsErrorSummary
        key="invalid"
        title={t('settings.errors.title', { count: live.shown.length })}
        items={live.shown.map((key) => ({
          id: `setting-${rowOf(key)}`,
          label: t(`${P}.${rowOf(key)}.label`),
          reason: errorOf(key),
        }))}
        focusSignal={live.attempts}
      />
    ),
    form.theirs === null ? null : (
      <SettingsConflictView key="conflict" conflictId={form.conflictId} changes={form.changes} />
    ),
    problem === null ? null : (
      <Banner key="problem" tone="critical">
        {t(`${P}.error.${problem}`)}
      </Banner>
    ),
  ].filter((node) => node !== null);

  const numberRow = (code: NumberCode) => (
    <SettingRow
      id={`setting-${code}`}
      settingId={code}
      label={t(`${P}.${code}.label`)}
      help={t(`${P}.${code}.help`, NUMBER_BOUNDS[code])}
      error={numberErrorOf(code)}
      changed={differs(form.saved, code)}
      disabled={!canManage}
    >
      <SettingInput
        name={code}
        inputMode="numeric"
        dir="ltr"
        autoComplete="off"
        className="md:max-w-48"
        value={form.draft[code]}
        onChange={(event) => setValue(code, event.target.value)}
        onBlur={() => {
          live.touch(code);
          if (code === PERIODS_CODE || code === SPECIAL_DAYS_CODE) live.touch('special-periods');
          else if (code !== GRACE_CODE) live.touch('reminder');
        }}
      />
    </SettingRow>
  );

  const timeRow = (code: typeof OPENS_CODE | typeof CLOSES_CODE) => (
    <SettingRow
      id={`setting-${code}`}
      settingId={code}
      label={t(`${P}.${code}.label`)}
      help={t(`${P}.${code}.help`)}
      error={errorOf(code) ?? (code === CLOSES_CODE ? errorOf('hours') : undefined)}
      changed={differs(form.saved, code)}
      disabled={!canManage}
    >
      <SettingInput
        name={code}
        type="time"
        dir="ltr"
        className="md:max-w-48"
        value={form.draft[code]}
        onChange={(event) => setValue(code, event.target.value)}
        onBlur={() => {
          live.touch(code);
          live.touch('hours');
        }}
      />
    </SettingRow>
  );

  const savedDays = daysOf(settingOf(form.saved, DAYS_CODE).value);
  const draftDays = daysOf(form.draft[DAYS_CODE]);
  const lastVersion = Math.max(...CODES.map((code) => settingOf(form.saved, code).version));

  return (
    <SettingsPage
      title={t(`${P}.title`)}
      lastChanged={{
        text: lastVersion === 0 ? t(`${P}.version-defaults`) : t(`${P}.changed-before`),
      }}
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      onSubmit={canManage ? save : undefined}
      dirty={canManage && form.dirty}
      dirtyCount={count}
      leave={chrome.leave}
      saveBar={
        canManage ? (
          <SaveBar
            {...chrome.saveBar({
              count,
              errorCount: live.shown.length,
              saving: form.saving,
              onDiscard: discard,
            })}
          />
        ) : null
      }
    >
      <SettingsSection title={t(`${P}.section.acceptance`)} description={t(`${P}.intro`)}>
        <SettingRow
          settingId={MODE_CODE}
          label={t(`${P}.${MODE_CODE}.label`)}
          help={t(`${P}.${MODE_CODE}.help`)}
          changed={differs(form.saved, MODE_CODE)}
          disabled={!canManage}
        >
          <SettingSelect
            name={MODE_CODE}
            className="md:max-w-48"
            value={form.draft[MODE_CODE]}
            options={MODE_VALUES.map((value) => ({
              value,
              label: t(`${P}.${MODE_CODE}.option.${value}`),
            }))}
            onChange={(event) => {
              const value = event.target.value;
              if ((MODE_VALUES as readonly string[]).includes(value)) setValue(MODE_CODE, value);
            }}
          />
        </SettingRow>
      </SettingsSection>
      <SettingsSection title={t(`${P}.section.times`)} description={t(`${P}.times-intro`)}>
        {numberRow(FAST_CODE)}
        {numberRow(BUSINESS_CODE)}
        {numberRow(REMINDER_CODE)}
      </SettingsSection>
      <SettingsSection title={t(`${P}.section.targets`)} description={t(`${P}.targets-intro`)}>
        {numberRow(FAST_TARGET_CODE)}
        {numberRow(BUSINESS_TARGET_CODE)}
      </SettingsSection>
      <SettingsSection title={t(`${P}.section.hours`)} description={t(`${P}.hours-intro`)}>
        <div id={`setting-${DAYS_CODE}`}>
          {WEEKDAYS.map((day, index) => (
            <SettingRow
              key={day}
              settingId={index === 0 ? DAYS_CODE : undefined}
              label={dayName(day)}
              error={index === WEEKDAYS.length - 1 ? errorOf(DAYS_CODE) : undefined}
              changed={draftDays.has(day) !== savedDays.has(day)}
              disabled={!canManage}
            >
              <SettingSwitch
                name={`${DAYS_CODE}-${day}`}
                onText={t(`${P}.open-day`)}
                offText={t(`${P}.closed-day`)}
                checked={draftDays.has(day)}
                onCheckedChange={(checked) => toggleDay(day, checked)}
              />
            </SettingRow>
          ))}
        </div>
        {timeRow(OPENS_CODE)}
        {timeRow(CLOSES_CODE)}
      </SettingsSection>
      <SettingsSection title={t(`${P}.section.ready`)}>{numberRow(GRACE_CODE)}</SettingsSection>
      {hasStoreHours ? (
        <>
          <SettingsSection
            title={t(`${P}.section.store-hours`)}
            description={t(`${P}.store-hours-intro`)}
          >
            <SettingRow
              id={`setting-${STORE_HOURS_CODE}`}
              settingId={STORE_HOURS_CODE}
              label={t(`${P}.${STORE_HOURS_CODE}.label`)}
              help={t(`${P}.${STORE_HOURS_CODE}.help`)}
              changed={differs(form.saved, STORE_HOURS_CODE)}
              disabled={!canManage}
            >
              <SettingSwitch
                name={STORE_HOURS_CODE}
                onText={t(`${P}.${STORE_HOURS_CODE}.on`)}
                offText={t(`${P}.${STORE_HOURS_CODE}.off`)}
                checked={form.draft[STORE_HOURS_CODE] === 'on'}
                onCheckedChange={(checked) => setValue(STORE_HOURS_CODE, checked ? 'on' : 'off')}
              />
            </SettingRow>
            {numberRow(PICKUP_DAYS_CODE)}
          </SettingsSection>
          <SettingsSection
            title={t(`${P}.section.store-limits`)}
            description={t(`${P}.store-limits-intro`)}
          >
            {numberRow(PAUSE_HOURS_CODE)}
            <SettingRow
              id={`setting-${BUSY_STEPS_CODE}`}
              settingId={BUSY_STEPS_CODE}
              label={t(`${P}.${BUSY_STEPS_CODE}.label`)}
              help={t(`${P}.${BUSY_STEPS_CODE}.help`, BUSY_STEPS_BOUNDS)}
              error={errorOf(BUSY_STEPS_CODE)}
              changed={differs(form.saved, BUSY_STEPS_CODE)}
              disabled={!canManage}
            >
              <SettingInput
                name={BUSY_STEPS_CODE}
                dir="ltr"
                autoComplete="off"
                className="md:max-w-48"
                value={form.draft[BUSY_STEPS_CODE]}
                onChange={(event) => setValue(BUSY_STEPS_CODE, event.target.value)}
                onBlur={() => live.touch(BUSY_STEPS_CODE)}
              />
            </SettingRow>
            {numberRow(CLOSED_DAYS_CODE)}
            {numberRow(PERIODS_CODE)}
            {numberRow(SPECIAL_DAYS_CODE)}
          </SettingsSection>
        </>
      ) : null}
      {reviewed && canManage ? (
        <SettingsSection title={t(`${P}.review-section`)}>
          <div className="px-5 py-4">
            <ReviewNoteField
              value={note}
              onChange={(next) => {
                setNote(next);
                setNoteError(null);
              }}
              error={noteError ?? undefined}
            />
          </div>
        </SettingsSection>
      ) : null}
      {confirm.dialog}
    </SettingsPage>
  );
}
