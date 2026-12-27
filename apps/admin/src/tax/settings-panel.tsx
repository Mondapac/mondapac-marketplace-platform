'use client';

import {
  Banner,
  SaveBar,
  SettingInput,
  SettingRow,
  SettingsPage,
  SettingsSection,
  toast,
  useSettingsForm,
  type FieldChange,
  type SaveResult,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import { dateFormat } from '../shared/intl.ts';
import {
  isNoteFailure,
  requestOf,
  ReviewNoteField,
  trimmedNote,
  useSentForReview,
} from '../shared/review-note.tsx';
import { formatMinor } from '../shipping/money.ts';
import { ControlsDialogs, ControlsSection, type ControlOpen } from './controls-section.tsx';
import { taxProblemOf } from './errors.ts';
import {
  focusOwnSection,
  OwnRegistrationDialogs,
  OwnRegistrationSection,
  type OwnOpen,
} from './own-registration-section.tsx';
import { OWN_PATH, type OwnRead, type OwnRegistrations } from './own-registration-types.ts';
import { ReadinessSection, readinessOf } from './readiness-section.tsx';
import { settingOf, toDraft, valuesOf, type TaxDraft } from './settings-form.ts';
import {
  MAX_PERCENT,
  MIN_PERCENT,
  PERCENT_CODE,
  PERIOD_CODE,
  TAX_SETTINGS_PATH,
  READINESS_CHECKS,
  THRESHOLD_CODE,
  type Counted,
  type Readiness,
  type ReadinessCheck,
  type TaxSetting,
  type TaxSettings,
} from './settings-types.ts';

const PAGE_CODES = [THRESHOLD_CODE, PERCENT_CODE, PERIOD_CODE] as const;

/**
 * Settings, Money & tax, Tax settings (tax section PR 1.1): what is open before real sales, the
 * settings with a Save bar, and the two controls that are changed with a reason and a two-step code
 * (ADR-0073 decisions 6.2 and 10). The server answers drive the page.
 */
export function TaxSettingsPanel({
  initial,
  initialReadiness,
  initialOwn,
  canManage,
  canManageOwn,
  csrfToken,
}: {
  readonly initial: TaxSettings;
  readonly initialReadiness: Readiness;
  readonly initialOwn: OwnRead;
  readonly canManage: boolean;
  /** Mondapac's own registration has a permission of its own. */
  readonly canManageOwn: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('tax-settings');
  const root = useTranslations();
  const locale = useLocale();
  const [readiness, setReadiness] = useState(initialReadiness);
  // The controls are read again after each decision, beside a draft of the form that stays as it is.
  const [controls, setControls] = useState(initial);
  const [open, setOpen] = useState<ControlOpen | null>(null);
  const [own, setOwn] = useState(initialOwn);
  const [ownOpen, setOwnOpen] = useState<OwnOpen | null>(null);
  const [ownReading, setOwnReading] = useState(false);
  const [outdated, setOutdated] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const chrome = useSettingsChrome();
  const sentForReview = useSentForReview();
  const { currency } = initial;

  async function read(): Promise<TaxSettings | null> {
    const fresh = await callApi<TaxSettings>('GET', TAX_SETTINGS_PATH);
    if (!fresh.ok && fresh.failure.status === 401) window.location.assign('/session-ended');
    setOutdated(!fresh.ok);
    if (!fresh.ok) return null;
    setControls(fresh.body);
    return fresh.body;
  }

  const setCount = (id: ReadinessCheck['id'], count: Counted) =>
    setReadiness((all) => ({ ...all, [id]: count }));

  /** Reads Mondapac's own registration again, and the check of it; false when that failed. */
  async function readOwn(): Promise<boolean> {
    setOwnReading(true);
    const fresh = await callApi<OwnRegistrations>('GET', OWN_PATH);
    setOwnReading(false);
    if (!fresh.ok && fresh.failure.status === 401) window.location.assign('/session-ended');
    // Beside what was read before, the page says that it is old; without it the section does.
    if (!fresh.ok) {
      setOutdated(own !== null);
      return false;
    }
    setOutdated(false);
    setOwn(fresh.body);
    const check = READINESS_CHECKS.find(({ id }) => id === 'registration');
    if (check !== undefined) setCount('registration', check.countOf(fresh.body));
    return true;
  }

  const labelOf = (code: string) =>
    code === THRESHOLD_CODE
      ? t('threshold.label', { currency })
      : t(code === PERCENT_CODE ? 'percent.label' : 'period.label');
  const wordOf = (code: string, draft: TaxDraft) => {
    if (code === THRESHOLD_CODE) return draft.threshold.trim() || t('threshold.none');
    return code === PERCENT_CODE ? `${draft.percent}%` : t(`period.${draft.period}`);
  };
  const changesOf = (saved: TaxSettings, draft: TaxDraft): readonly FieldChange[] => {
    const values = valuesOf(draft, currency);
    return PAGE_CODES.filter((code) => values[code] !== settingOf(saved, code).value).map(
      (code) => ({
        key: code,
        label: labelOf(code),
        saved: wordOf(code, toDraft(saved)),
        yours: wordOf(code, draft),
      }),
    );
  };
  const form = useSettingsForm<TaxSettings, TaxDraft>({
    initial,
    toDraft,
    // Each setting has its own version; every change is sent with the one it was read at.
    versionOf: () => 0,
    reload: read,
    changes: changesOf,
  });
  const { draft, saved } = form;
  const count = canManage ? form.count : 0;
  const values = valuesOf(draft, currency);
  const changed = (code: string) => values[code] !== settingOf(saved, code).value;
  const reviewed = PAGE_CODES.some((code) => settingOf(saved, code).review.reviewed);
  const errorsNow = tried ? PAGE_CODES.filter((code) => values[code] === null).length : 0;
  const set = (part: Partial<TaxDraft>) => form.setDraft((old) => ({ ...old, ...part }));

  function reset() {
    setProblem(null);
    setNote('');
    setNoteError(null);
    setTried(false);
  }

  async function save() {
    setProblem(null);
    setTried(true);
    const sent = reviewed ? trimmedNote(note) : null;
    setNoteError(reviewed && sent === null ? 'required' : null);
    const wrong = PAGE_CODES.find((code) => values[code] === null);
    if (wrong !== undefined) document.getElementById(wrong)?.focus();
    if (wrong !== undefined || (reviewed && sent === null)) return;
    const result = await form.run(async (): Promise<SaveResult<TaxSettings>> => {
      const answer = await callApi<{ readonly settings: readonly TaxSetting[] }>(
        'PUT',
        TAX_SETTINGS_PATH,
        {
          changes: form.changes.map(({ key }) => ({
            code: key,
            value: values[key],
            expectedVersion: settingOf(saved, key).version,
          })),
          ...(sent === null ? {} : { note: sent }),
        },
        csrfToken,
      );
      if (answer.ok) {
        const rows = new Map(answer.body.settings.map((row) => [row.code, row]));
        for (const row of rows.values()) {
          if (requestOf(row) !== null) sentForReview(row);
        }
        return {
          status: 'saved',
          saved: { ...saved, settings: saved.settings.map((row) => rows.get(row.code) ?? row) },
        };
      }
      const key = taxProblemOf(answer.failure);
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      else if (isNoteFailure(answer.failure)) setNoteError('rejected');
      else if (key === 'setting-changed') return { status: 'conflict' };
      else setProblem(key);
      return { status: 'failed' };
    });
    if (result.status === 'saved') {
      reset();
      toast.success(t('saved'));
    } else if (result.status === 'conflict' && result.reloaded === false) {
      setProblem('setting-changed');
    }
  }

  const { open: openChecks, unknown } = readinessOf(readiness);
  const banners = [
    canManage ? null : (
      <Banner key="read-only" tone="info">
        {t('read-only')}
      </Banner>
    ),
    <Banner key="readiness" tone={openChecks > 0 || unknown ? 'attention' : 'info'}>
      {openChecks > 0 ? t('readiness.open', { count: openChecks }) : null}
      {openChecks > 0 && unknown ? ' ' : null}
      {unknown ? t('readiness.unknown') : null}
      {openChecks === 0 && !unknown ? t('readiness.none') : null}
    </Banner>,
    outdated ? (
      <Banner key="outdated" tone="attention">
        {t('reload-failed')}
      </Banner>
    ) : null,
    form.theirs === null ? null : (
      <SettingsConflictView key="conflict" conflictId={form.conflictId} changes={form.changes} />
    ),
    problem === null ? null : (
      <Banner key="problem" tone="critical">
        {root(`tax.error.${problem}`)}
      </Banner>
    ),
  ];

  const money = (minor: number) => formatMinor(String(minor), currency, locale);
  const { invoiceLimits: limits, yearStartMonth } = saved;
  // The month's own name; the day and the year do not show.
  const yearStart =
    yearStartMonth === null
      ? null
      : dateFormat(locale, { month: 'long', timeZone: 'UTC' }).format(
          new Date(Date.UTC(2000, yearStartMonth - 1, 1)),
        );

  return (
    <SettingsPage
      title={t('title')}
      banner={<div className="flex flex-col gap-3">{banners}</div>}
      onSubmit={canManage ? () => void save() : undefined}
      dirty={count > 0}
      dirtyCount={count}
      leave={chrome.leave}
      saveBar={
        canManage ? (
          <SaveBar
            {...chrome.saveBar({
              count,
              errorCount: errorsNow,
              saving: form.saving,
              onDiscard: () => {
                form.discard();
                reset();
              },
            })}
          />
        ) : null
      }
      overlay={
        <>
          <ControlsDialogs
            open={open}
            settings={controls}
            csrfToken={csrfToken}
            onClose={() => setOpen(null)}
            onReload={async () => {
              // Whether a second admin is required also decides who may record a registration.
              if (own !== null && own !== 'no-access') void readOwn();
              return read();
            }}
          />
          {own === null || own === 'no-access' ? null : (
            <OwnRegistrationDialogs
              open={ownOpen}
              own={own}
              csrfToken={csrfToken}
              onOpen={setOwnOpen}
              onReload={readOwn}
            />
          )}
        </>
      }
    >
      <ReadinessSection
        readiness={readiness}
        onRead={(id, counted) => {
          setCount(id, counted);
          if (id === 'registration' && own === null) void readOwn();
        }}
      />
      <OwnRegistrationSection
        read={own}
        canManage={canManageOwn}
        loading={ownReading}
        onOpen={setOwnOpen}
        onReload={() => void readOwn().then((done) => done && focusOwnSection())}
      />
      <SettingsSection title={t('section')}>
        <SettingRow
          id={THRESHOLD_CODE}
          settingId="tax-seller-threshold"
          label={t('threshold.label', { currency })}
          help={t('threshold.help')}
          changed={changed(THRESHOLD_CODE)}
          disabled={!canManage}
          error={tried && values[THRESHOLD_CODE] === null ? t('threshold.invalid') : undefined}
        >
          <SettingInput
            name="threshold"
            inputMode="decimal"
            autoComplete="off"
            dir="ltr"
            value={draft.threshold}
            onChange={(event) => set({ threshold: event.target.value })}
          />
        </SettingRow>
        <SettingRow
          id={PERCENT_CODE}
          settingId="tax-seller-warning-percent"
          label={t('percent.label')}
          help={t('percent.help')}
          changed={changed(PERCENT_CODE)}
          disabled={!canManage}
          error={
            tried && values[PERCENT_CODE] === null
              ? t('percent.invalid', { min: MIN_PERCENT, max: MAX_PERCENT })
              : undefined
          }
        >
          <SettingInput
            name="percent"
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            value={draft.percent}
            onChange={(event) => set({ percent: event.target.value })}
          />
        </SettingRow>
        <SettingRow
          settingId="tax-report-period"
          group
          label={t('period.label')}
          help={yearStart === null ? t('period.help') : t('period.help-year', { month: yearStart })}
          changed={changed(PERIOD_CODE)}
          disabled={!canManage}
        >
          <div className="flex flex-col">
            {['month', 'quarter'].map((value) => (
              <label
                key={value}
                className={`flex items-center gap-3 max-lg:min-h-11 lg:min-h-8 ${canManage ? 'cursor-pointer' : 'cursor-not-allowed text-fg-muted'}`}
              >
                <input
                  type="radio"
                  name="period"
                  value={value}
                  checked={draft.period === value}
                  disabled={!canManage}
                  className={`size-5 shrink-0 accent-accent disabled:cursor-not-allowed ${
                    changed(PERIOD_CODE) && draft.period === value
                      ? 'outline-2 outline-offset-2 outline-attention-solid'
                      : ''
                  }`}
                  onChange={() => set({ period: value })}
                />
                {t(`period.${value}`)}
              </label>
            ))}
          </div>
        </SettingRow>
        <SettingRow
          settingId="tax-invoice-limits"
          label={t('limits.label')}
          help={limits === null ? undefined : t('limits.help')}
          plain
        >
          {limits === null ? (
            <p className="m-0">{t('limits.none')}</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              <li>{t('limits.required', { amount: money(limits.requiredMinor) })}</li>
              <li>{t('limits.buyer', { amount: money(limits.buyerDetailsMinor) })}</li>
            </ul>
          )}
        </SettingRow>
        {reviewed && canManage && count > 0 ? (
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
        ) : null}
      </SettingsSection>
      <ControlsSection settings={controls} canManage={canManage} onOpen={setOpen} />
    </SettingsPage>
  );
}
