'use client';

import {
  Banner,
  Button,
  SaveBar,
  SettingCheckbox,
  SettingInput,
  SettingRow,
  SettingSelect,
  SettingsErrorSummary,
  SettingsPage,
  SettingsSection,
  Tabs,
  tabIdOf,
  toast,
  useLiveErrors,
  useSettingsForm,
  type FieldChange,
  type SaveResult,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import {
  isNoteFailure,
  ReviewNoteField,
  trimmedNote,
  useSentForReview,
} from '../shared/review-note.tsx';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { reviewsProblemOf } from './errors.ts';
import { ReviewsHistory } from './reviews-history.tsx';
import { ReviewsStopDialog } from './reviews-stop-dialog.tsx';
import {
  BODY_MAX_CODE,
  CHAR_RUN_CODE,
  CHECKS,
  checkCode,
  DAILY_CAP_CODE,
  EDIT_WINDOW_CODE,
  FORM_CODES,
  NUMBER_BOUNDS,
  NUMBER_CODES,
  numberValueOf,
  PRODUCT_REVIEWS_CODE,
  PUBLISH_MODE_CODE,
  PUBLISH_MODE_VALUES,
  REPLY_EDIT_WINDOW_CODE,
  REPLY_MAX_CODE,
  REVIEW_WINDOW_CODE,
  REVIEWS_SETTINGS_PATH,
  reviewsSettingsOf,
  SELLER_RATINGS_CODE,
  SELLER_REPLY_CODE,
  SELLER_REPORT_CODE,
  settingOf,
  STATUS_CODE,
  STATUS_VALUES,
  STOP_CODE,
  SWITCH_CODES,
  TAB_OF,
  TABS,
  TITLE_MAX_CODE,
  WORD_SHARE_CODE,
  type FormCode,
  type NumberCode,
  type ReviewsSetting,
  type ReviewsSettingsAnswer,
  type Tab,
} from './types.ts';

const P = 'reviews-settings';
const PANEL_ID = 'reviews-settings-panel';
type Draft = Readonly<Record<FormCode, string>>;

const toDraft = (answer: ReviewsSettingsAnswer): Draft =>
  Object.fromEntries(FORM_CODES.map((code) => [code, settingOf(answer, code).value])) as Draft;
/** Changes with each setting's own version; the sum only tells the form that one moved. */
const versionOf = (answer: ReviewsSettingsAnswer) =>
  FORM_CODES.reduce((sum, code) => sum + settingOf(answer, code).version, 0);

async function reload(): Promise<ReviewsSettingsAnswer | null> {
  const fresh = await callApi<unknown>('GET', REVIEWS_SETTINGS_PATH);
  return fresh.ok ? reviewsSettingsOf(fresh.body) : null;
}

const isNumberCode = (code: FormCode): code is NumberCode =>
  (NUMBER_CODES as readonly string[]).includes(code);
const isSwitchCode = (code: string): boolean => (SWITCH_CODES as readonly string[]).includes(code);

/** The draft's value as the API takes it, or null when it is not allowed. */
const sentValue = (code: FormCode, typed: string): string | null =>
  isNumberCode(code) ? numberValueOf(code, typed) : typed;

/**
 * Settings › Catalogue › Buyer reviews (reviews v2 phase 0): whether buyer reviews are on, off,
 * for the team only or read-only, what buyers rate and until when, how reviews are published and
 * checked, and what sellers may do, on tabs, with the History of every setting. One save writes
 * every changed setting with the version the admin saw, all or nothing, after a fresh two-step
 * code; the answer drives the screen. The emergency stop in the header is switched on its own,
 * with a reason.
 */
export function ReviewsSettingsPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: ReviewsSettingsAnswer;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const chrome = useSettingsChrome();
  const guarded = useGuardedCall();
  const sentForReview = useSentForReview();
  const [tab, setTab] = useState<Tab>('general');
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const [stop, setStop] = useState<ReviewsSetting>(settingOf(initial, STOP_CODE));
  const [stopOpen, setStopOpen] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const stopOn = stop.value === 'on';

  const labelOf = (code: string) => t(`${P}.${code}.label`);
  const valueOf = (code: string, value: string): string => {
    if (code === STATUS_CODE || code === PUBLISH_MODE_CODE) {
      return t(`${P}.${code}.option.${value}`);
    }
    if (code === STOP_CODE || isSwitchCode(code)) return t(`${P}.state.${value}`);
    return value;
  };

  const form = useSettingsForm<ReviewsSettingsAnswer, Draft>({
    initial,
    toDraft,
    versionOf,
    reload,
    changes: (saved, draft): readonly FieldChange[] =>
      FORM_CODES.filter((code) => draft[code].trim() !== settingOf(saved, code).value).map(
        (code) => ({
          key: code,
          label: labelOf(code),
          saved: valueOf(code, settingOf(saved, code).value),
          yours: valueOf(code, draft[code].trim()),
        }),
      ),
  });
  // After a conflict the versions to send are those saved now.
  const baseline = form.theirs ?? form.saved;
  const moved = (code: FormCode) => form.draft[code].trim() !== settingOf(baseline, code).value;
  const failing: readonly NumberCode[] = NUMBER_CODES.filter(
    (code) => moved(code) && numberValueOf(code, form.draft[code]) === null,
  );
  const live = useLiveErrors<NumberCode>(failing);
  const count = canManage ? form.count : 0;
  const reviewed = FORM_CODES.some((code) => settingOf(form.saved, code).review?.reviewed === true);

  const setValue = (code: FormCode, value: string) =>
    form.setDraft((current) => ({ ...current, [code]: value }));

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
      // The first wrong number may be on another tab: show that tab, so the summary's link lands.
      const first = failing[0];
      if (first !== undefined) setTab(TAB_OF[first]);
      return;
    }
    const sent = reviewed ? trimmedNote(note) : null;
    if (reviewed && sent === null) {
      setNoteError('required');
      return;
    }
    setNoteError(null);
    const result = await form.run(async (): Promise<SaveResult<ReviewsSettingsAnswer>> => {
      const latest = form.theirs ?? form.saved;
      const changes = FORM_CODES.flatMap((code) => {
        const value = sentValue(code, form.draft[code]);
        const row = settingOf(latest, code);
        return value === null || value === row.value
          ? []
          : [{ code, value, expectedVersion: row.version }];
      });
      const answer = await guarded<{
        settings: readonly (ReviewsSetting & { request?: unknown })[];
      }>(
        'PUT',
        REVIEWS_SETTINGS_PATH,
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
      else if (reviewsProblemOf(answer.failure) === 'conflict') return { status: 'conflict' };
      else setProblem(reviewsProblemOf(answer.failure));
      return { status: 'failed' };
    });
    if (result.status === 'saved') {
      setNote('');
      live.reset();
      setHistoryVersion((value) => value + 1);
      toast.success(t(`${P}.saved`));
    } else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  async function stopSwitched(row: ReviewsSetting | null) {
    if (row !== null) {
      setStop(row);
      setHistoryVersion((value) => value + 1);
      toast.success(t(row.value === 'on' ? `${P}.stop.saved-on` : `${P}.stop.saved-off`));
      return;
    }
    // Stale or unclear: read the stop again, so the header shows what is in force.
    const fresh = await reload();
    if (fresh !== null) setStop(settingOf(fresh, STOP_CODE));
    setProblem('stop-refreshed');
  }

  const errorOf = (code: NumberCode): string | undefined =>
    live.has(code) ? t(`${P}.invalid-number`, NUMBER_BOUNDS[code]) : undefined;

  const banners = [
    stopOn ? (
      <Banner key="stop" tone="critical" title={t(`${P}.stop.on-title`)}>
        <p>{t(`${P}.stop.on-banner`)}</p>
      </Banner>
    ) : null,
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
          label: labelOf(code),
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

  const changed = (code: FormCode) => form.draft[code].trim() !== settingOf(form.saved, code).value;

  const numberRow = (code: NumberCode) => (
    <SettingRow
      key={code}
      id={`setting-${code}`}
      settingId={code}
      label={labelOf(code)}
      help={t(`${P}.${code}.help`, NUMBER_BOUNDS[code])}
      error={errorOf(code)}
      changed={changed(code)}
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
        onBlur={() => live.touch(code)}
      />
    </SettingRow>
  );

  const switchRow = (code: FormCode, help?: ReactNode) => (
    <SettingRow
      key={code}
      settingId={code}
      label={labelOf(code)}
      help={help ?? t(`${P}.${code}.help`)}
      changed={changed(code)}
      disabled={!canManage}
    >
      <SettingCheckbox
        name={code}
        text={t(`${P}.state.${form.draft[code] === 'on' ? 'on' : 'off'}`)}
        checked={form.draft[code] === 'on'}
        onChange={(event) => setValue(code, event.target.checked ? 'on' : 'off')}
      />
    </SettingRow>
  );

  const choiceRow = (
    code: typeof STATUS_CODE | typeof PUBLISH_MODE_CODE,
    values: readonly string[],
  ) => (
    <SettingRow
      settingId={code}
      label={labelOf(code)}
      // The words of the value in force in the draft, so the admin reads what it does first.
      help={t(`${P}.${code}.about.${form.draft[code]}`)}
      changed={changed(code)}
      disabled={!canManage}
    >
      <SettingSelect
        name={code}
        className="md:max-w-56"
        value={form.draft[code]}
        options={values.map((value) => ({ value, label: t(`${P}.${code}.option.${value}`) }))}
        onChange={(event) => {
          if (values.includes(event.target.value)) setValue(code, event.target.value);
        }}
      />
    </SettingRow>
  );

  const tabs: Readonly<Record<Tab, ReactNode>> = {
    general: (
      <>
        <SettingsSection title={t(`${P}.section.status`)}>
          {choiceRow(STATUS_CODE, STATUS_VALUES)}
        </SettingsSection>
        <SettingsSection title={t(`${P}.section.rate`)}>
          {switchRow(PRODUCT_REVIEWS_CODE)}
          {switchRow(SELLER_RATINGS_CODE)}
        </SettingsSection>
        <SettingsSection title={t(`${P}.section.windows`)}>
          {numberRow(REVIEW_WINDOW_CODE)}
          {numberRow(EDIT_WINDOW_CODE)}
        </SettingsSection>
        <SettingsSection title={t(`${P}.section.content`)}>
          {numberRow(TITLE_MAX_CODE)}
          {numberRow(BODY_MAX_CODE)}
        </SettingsSection>
      </>
    ),
    moderation: (
      <>
        <SettingsSection title={t(`${P}.section.publish`)}>
          {choiceRow(PUBLISH_MODE_CODE, PUBLISH_MODE_VALUES)}
        </SettingsSection>
        <SettingsSection title={t(`${P}.section.checks`)} description={t(`${P}.checks-intro`)}>
          {CHECKS.map((check) => switchRow(checkCode(check)))}
        </SettingsSection>
        <SettingsSection title={t(`${P}.section.repeated`)}>
          {numberRow(CHAR_RUN_CODE)}
          {numberRow(WORD_SHARE_CODE)}
        </SettingsSection>
        <SettingsSection title={t(`${P}.section.abuse`)}>
          {numberRow(DAILY_CAP_CODE)}
        </SettingsSection>
      </>
    ),
    sellers: (
      <>
        <SettingsSection title={t(`${P}.section.replies`)}>
          {switchRow(SELLER_REPLY_CODE)}
          {numberRow(REPLY_EDIT_WINDOW_CODE)}
          {numberRow(REPLY_MAX_CODE)}
        </SettingsSection>
        <SettingsSection title={t(`${P}.section.reports`)}>
          {switchRow(SELLER_REPORT_CODE)}
        </SettingsSection>
      </>
    ),
    history: (
      <SettingsSection title={t(`${P}.history.section`)} description={t(`${P}.history.intro`)}>
        <ReviewsHistory labelOf={labelOf} valueOf={valueOf} version={historyVersion} />
      </SettingsSection>
    ),
  };

  const lastVersion = Math.max(
    ...[...FORM_CODES, STOP_CODE].map((code) =>
      code === STOP_CODE ? stop.version : settingOf(form.saved, code).version,
    ),
  );

  return (
    <SettingsPage
      title={t(`${P}.title`)}
      lastChanged={{
        text: lastVersion === 0 ? t(`${P}.version-defaults`) : t(`${P}.changed-before`),
      }}
      actions={
        canManage ? (
          <Button
            variant={stopOn ? 'secondary' : 'destructive-solid'}
            onClick={() => setStopOpen(true)}
          >
            {stopOn ? t(`${P}.stop.turn-off`) : t(`${P}.stop.turn-on`)}
          </Button>
        ) : undefined
      }
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      onSubmit={canManage ? () => void save() : undefined}
      dirty={canManage && form.dirty}
      dirtyCount={count}
      leave={chrome.leave}
      overlay={
        canManage ? (
          <ReviewsStopDialog
            open={stopOpen}
            stop={stop}
            csrfToken={csrfToken}
            onClose={() => setStopOpen(false)}
            onSwitched={(row) => void stopSwitched(row)}
          />
        ) : null
      }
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
      <Tabs
        label={t(`${P}.tabs.label`)}
        panelId={PANEL_ID}
        activeId={tab}
        onSelect={(id) =>
          setTab((TABS as readonly string[]).includes(id) ? (id as Tab) : 'general')
        }
        items={TABS.map((id) => ({ id, label: t(`${P}.tabs.${id}`) }))}
      />
      <div
        id={PANEL_ID}
        role="tabpanel"
        aria-labelledby={tabIdOf(PANEL_ID, tab)}
        className="flex flex-col gap-6"
      >
        {tabs[tab]}
      </div>
      {reviewed && canManage && (tab !== 'history' || form.dirty) ? (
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
