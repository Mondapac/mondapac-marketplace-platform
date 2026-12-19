'use client';

import {
  Banner,
  SaveBar,
  SettingInput,
  SettingRow,
  SettingSwitch,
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
import { foodDataProblemOf } from './errors.ts';
import {
  BARCODE_CODE,
  BUYER_DISPLAY_CODE,
  COVERAGE_CODE,
  FOOD_DATA_PATH,
  foodDataAnswerOf,
  LABEL_PHOTO_CODE,
  LOW_CARB_CODE,
  LOW_SALT_CODE,
  LOW_SUGAR_CODE,
  NUMBER_BOUNDS,
  NUMBER_CODES,
  numberValueOf,
  settingOf,
  SWITCH_CODES,
  type FoodDataAnswer,
  type FoodDataSetting,
  type NumberCode,
  type SwitchCode,
} from './types.ts';

const P = 'food-data-settings';
const CODES = [...SWITCH_CODES, ...NUMBER_CODES] as const;
type Code = (typeof CODES)[number];
type Draft = Readonly<Record<Code, string>>;

const toDraft = (answer: FoodDataAnswer): Draft =>
  Object.fromEntries(CODES.map((code) => [code, settingOf(answer, code).value])) as Draft;
/** Changes with each setting's own version; the sum only tells the form that one moved. */
const versionOf = (answer: FoodDataAnswer) =>
  CODES.reduce((sum, code) => sum + settingOf(answer, code).version, 0);

async function reload(): Promise<FoodDataAnswer | null> {
  const fresh = await callApi<unknown>('GET', FOOD_DATA_PATH);
  return fresh.ok ? foodDataAnswerOf(fresh.body) : null;
}

const isNumberCode = (code: Code): code is NumberCode =>
  (NUMBER_CODES as readonly string[]).includes(code);

/** The draft's value as the API takes it (a number trimmed), or null when it is not allowed. */
const sentValue = (code: Code, typed: string): string | null =>
  isNumberCode(code) ? numberValueOf(code, typed) : typed;

/**
 * Settings › Food & diet › Food data (diet and allergen plan): whether the buyer site
 * shows diet and allergen data and the Food preferences page, how sellers may fill the data
 * (manual entry is always on), the thresholds of the computed labels and when a category offers
 * a "free from" filter. One save writes every changed setting with the version the admin saw, all
 * or nothing, and asks for a fresh two-step code first (`settings.food-data.change`).
 */
export function FoodDataPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: FoodDataAnswer;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const chrome = useSettingsChrome();
  const guarded = useGuardedCall();
  const [problem, setProblem] = useState<string | null>(null);
  const [status, setStatus] = useState({
    labelRead: initial.labelRead,
    barcodeAvailable: initial.barcodeAvailable,
  });

  const shown = (code: Code, value: string) =>
    isNumberCode(code) ? value : t(`${P}.state.${value === 'on' ? 'on' : 'off'}`);

  const form = useSettingsForm<FoodDataAnswer, Draft>({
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
  const baseline = form.theirs ?? form.saved;
  const failing = NUMBER_CODES.filter(
    (code) =>
      form.draft[code].trim() !== settingOf(baseline, code).value &&
      numberValueOf(code, form.draft[code]) === null,
  );
  const live = useLiveErrors<NumberCode>(failing);
  const count = canManage ? form.count : 0;

  const setValue = (code: Code, value: string) =>
    form.setDraft((current) => ({ ...current, [code]: value }));

  function discard() {
    form.discard();
    live.reset();
    setProblem(null);
  }

  async function save() {
    setProblem(null);
    if (failing.length > 0) {
      live.attempt();
      return;
    }
    const result = await form.run(async (): Promise<SaveResult<FoodDataAnswer>> => {
      const latest = form.theirs ?? form.saved;
      const changes = CODES.flatMap((code) => {
        const value = sentValue(code, form.draft[code]);
        const row = settingOf(latest, code);
        return value === null || value === row.value
          ? []
          : [{ code, value, expectedVersion: row.version }];
      });
      const answer = await guarded<{ settings: readonly FoodDataSetting[] }>(
        'PUT',
        FOOD_DATA_PATH,
        { changes },
        csrfToken,
      );
      if (answer.ok) {
        const changed = answer.body.settings;
        const codes = new Set(changed.map((row) => row.code));
        const rest = latest.settings.filter((row) => !codes.has(row.code));
        // The label status depends on the saved switch: read it again, keep the form's answer.
        const fresh = await reload();
        if (fresh !== null) {
          setStatus({ labelRead: fresh.labelRead, barcodeAvailable: fresh.barcodeAvailable });
        }
        return {
          status: 'saved',
          saved: { ...latest, settings: [...rest, ...changed] },
        };
      }
      if (isStepUpCancelled(answer)) return { status: 'failed' };
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      else if (foodDataProblemOf(answer.failure) === 'conflict') return { status: 'conflict' };
      else setProblem(foodDataProblemOf(answer.failure));
      return { status: 'failed' };
    });
    if (result.status === 'saved') {
      live.reset();
      toast.success(t(`${P}.saved`));
    } else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  const errorOf = (code: NumberCode) =>
    live.has(code) ? t(`${P}.invalid-number`, NUMBER_BOUNDS[code]) : undefined;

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
        items={live.shown.map((code) => ({
          id: `setting-${code}`,
          label: t(`${P}.${code}.label`),
          reason: errorOf(code),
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

  const switchRow = (code: SwitchCode, help: string, locked = false) => (
    <SettingRow
      settingId={code}
      label={t(`${P}.${code}.label`)}
      help={help}
      changed={form.draft[code] !== settingOf(form.saved, code).value}
      disabled={!canManage || (locked && settingOf(form.saved, code).value !== 'on')}
    >
      <SettingSwitch
        name={code}
        onText={t(`${P}.state.on`)}
        offText={t(`${P}.state.off`)}
        checked={form.draft[code] === 'on'}
        onCheckedChange={(checked) => setValue(code, checked ? 'on' : 'off')}
      />
    </SettingRow>
  );

  const numberRow = (code: NumberCode) => (
    <SettingRow
      id={`setting-${code}`}
      settingId={code}
      label={t(`${P}.${code}.label`)}
      help={t(`${P}.${code}.help`, NUMBER_BOUNDS[code])}
      error={errorOf(code)}
      changed={form.draft[code].trim() !== settingOf(form.saved, code).value}
      disabled={!canManage}
    >
      <SettingInput
        name={code}
        inputMode="numeric"
        dir="ltr"
        autoComplete="off"
        value={form.draft[code]}
        onChange={(event) => setValue(code, event.target.value)}
        onBlur={() => live.touch(code)}
      />
    </SettingRow>
  );

  // Off is its own reason: the help then needs no second sentence.
  const labelHelp =
    status.labelRead.ready || status.labelRead.reason === 'method-off'
      ? t(`${P}.${LABEL_PHOTO_CODE}.help`)
      : `${t(`${P}.${LABEL_PHOTO_CODE}.help`)} ${t(`${P}.label-read.${status.labelRead.reason ?? 'unreadable'}`)}`;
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
      <SettingsSection title={t(`${P}.section.buyers`)} description={t(`${P}.buyers-intro`)}>
        {switchRow(BUYER_DISPLAY_CODE, t(`${P}.${BUYER_DISPLAY_CODE}.help`))}
      </SettingsSection>
      <SettingsSection title={t(`${P}.section.entry`)} description={t(`${P}.entry-intro`)}>
        {switchRow(LABEL_PHOTO_CODE, labelHelp)}
        {switchRow(
          BARCODE_CODE,
          status.barcodeAvailable
            ? t(`${P}.${BARCODE_CODE}.help`)
            : t(`${P}.${BARCODE_CODE}.help-pending`),
          !status.barcodeAvailable,
        )}
      </SettingsSection>
      <SettingsSection title={t(`${P}.section.labels`)} description={t(`${P}.labels-intro`)}>
        {numberRow(LOW_SUGAR_CODE)}
        {numberRow(LOW_SALT_CODE)}
        {numberRow(LOW_CARB_CODE)}
      </SettingsSection>
      <SettingsSection title={t(`${P}.section.filter`)} description={t(`${P}.filter-intro`)}>
        {numberRow(COVERAGE_CODE)}
      </SettingsSection>
    </SettingsPage>
  );
}
