'use client';

import {
  Banner,
  SaveBar,
  SettingCheckbox,
  SettingInput,
  SettingRow,
  SettingSelect,
  SettingsErrorSummary,
  SettingsPage,
  SettingsSection,
  toast,
  useLiveErrors,
  useSettingsForm,
  type FieldChange,
  type SaveResult,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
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
  isTargetFailure,
  orderAcceptanceProblemOf,
} from './errors.ts';
import {
  BUSINESS_CODE,
  BUSINESS_TARGET_CODE,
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
  REMINDER_CODE,
  settingOf,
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
] as const;
type Code = (typeof CODES)[number];
type Draft = Readonly<Record<Code, string>>;
/**
 * The fields the page checks before a save; `hours` is the pair that must open before closing, and
 * `over:<target>` a target longer than its acceptance time.
 */
type Problem =
  | NumberCode
  | typeof DAYS_CODE
  | typeof OPENS_CODE
  | typeof CLOSES_CODE
  | 'hours'
  | 'reminder'
  | `over:${TargetCode}`;
const TARGET_CODES = Object.keys(TARGET_TIMES) as readonly TargetCode[];

const toDraft = (answer: OrderAcceptanceAnswer): Draft =>
  Object.fromEntries(CODES.map((code) => [code, settingOf(answer, code).value])) as Draft;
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
  return typed;
}

/**
 * Settings › Orders › Order acceptance (seller accept flow, phase 2): whether sellers accept each
 * paid order by hand or it is accepted at payment, how long a seller has to answer, the business
 * hours those minutes count in, and how long past its ready-by time an order may stay not ready.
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
  const t = useTranslations();
  const chrome = useSettingsChrome();
  // Every change asks a fresh two-step code first (settings.order-acceptance.change).
  const guarded = useGuardedCall();
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const sentForReview = useSentForReview();

  const dayName = (day: number) => t(`${P}.day.${day}`);
  const shown = (code: Code, value: string) => {
    if (code === MODE_CODE) return t(`${P}.${MODE_CODE}.option.${value}`);
    if (code === DAYS_CODE) {
      return [...daysOf(value)].map(dayName).join(', ') || t(`${P}.no-days`);
    }
    return value;
  };

  const form = useSettingsForm<OrderAcceptanceAnswer, Draft>({
    initial,
    toDraft,
    versionOf,
    reload,
    changes: (saved, draft): readonly FieldChange[] =>
      CODES.filter((code) => draft[code].trim() !== settingOf(saved, code).value).map((code) => ({
        key: code,
        label: t(`${P}.${code}.label`),
        saved: shown(code, settingOf(saved, code).value),
        yours: shown(code, draft[code].trim()),
      })),
  });
  // After a conflict the versions to send are those saved now.
  const baseline = form.theirs ?? form.saved;
  const moved = (code: Code) => form.draft[code].trim() !== settingOf(baseline, code).value;
  const opens = timeValueOf(form.draft[OPENS_CODE]);
  const closes = timeValueOf(form.draft[CLOSES_CODE]);
  // The reminder must be shorter than both acceptance times, as the API checks (0 is off).
  const sentMinutes = (code: NumberCode) => {
    const value = numberValueOf(code, form.draft[code]);
    return value === null ? null : Number(value);
  };
  const reminderMinutes = sentMinutes(REMINDER_CODE);
  const fastMinutes = sentMinutes(FAST_CODE);
  const businessMinutes = sentMinutes(BUSINESS_CODE);
  const reminderTooLong =
    (moved(REMINDER_CODE) || moved(FAST_CODE) || moved(BUSINESS_CODE)) &&
    reminderMinutes !== null &&
    fastMinutes !== null &&
    businessMinutes !== null &&
    reminderMinutes > 0 &&
    reminderMinutes >= Math.min(fastMinutes, businessMinutes);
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

  async function save() {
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
    if (key.startsWith('over:')) return t(`${P}.error.target`);
    return t(`${P}.invalid-number`, NUMBER_BOUNDS[key as NumberCode]);
  };
  /** The row an error belongs to (the hours pair on the closing time, an overlong target on itself). */
  const rowOf = (key: Problem): Code => {
    if (key === 'hours') return CLOSES_CODE;
    if (key === 'reminder') return REMINDER_CODE;
    if (key.startsWith('over:')) return key.slice('over:'.length) as TargetCode;
    return key as Code;
  };
  /** A number row shows its bounds error, or for a target the error of being too long. */
  const numberErrorOf = (code: NumberCode): string | undefined =>
    errorOf(code) ??
    ((TARGET_CODES as readonly string[]).includes(code)
      ? errorOf(`over:${code as TargetCode}`)
      : undefined);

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
      error={numberErrorOf(code) ?? (code === REMINDER_CODE ? errorOf('reminder') : undefined)}
      changed={form.draft[code].trim() !== settingOf(form.saved, code).value}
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
          if (code !== GRACE_CODE) live.touch('reminder');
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
      changed={form.draft[code].trim() !== settingOf(form.saved, code).value}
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
      onSubmit={canManage ? () => void save() : undefined}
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
          changed={form.draft[MODE_CODE] !== settingOf(form.saved, MODE_CODE).value}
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
              <SettingCheckbox
                name={`${DAYS_CODE}-${day}`}
                text={draftDays.has(day) ? t(`${P}.open-day`) : t(`${P}.closed-day`)}
                checked={draftDays.has(day)}
                onChange={(event) => toggleDay(day, event.target.checked)}
              />
            </SettingRow>
          ))}
        </div>
        {timeRow(OPENS_CODE)}
        {timeRow(CLOSES_CODE)}
      </SettingsSection>
      <SettingsSection title={t(`${P}.section.ready`)}>{numberRow(GRACE_CODE)}</SettingsSection>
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
    </SettingsPage>
  );
}
