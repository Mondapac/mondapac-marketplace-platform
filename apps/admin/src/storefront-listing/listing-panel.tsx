'use client';

import {
  Banner,
  RadioGroup,
  SaveBar,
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
import { StorefrontTabs } from '../appearance/storefront-tabs.tsx';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import {
  isNoteFailure,
  ReviewNoteField,
  trimmedNote,
  useSentForReview,
} from '../shared/review-note.tsx';
import { listingProblemOf } from './errors.ts';
import {
  AUTO_LOADS_CODE,
  AUTO_LOADS_MAX,
  CODES,
  LISTING_PATH,
  listingAnswerOf,
  MAX_PRODUCTS_CODE,
  MAX_PRODUCTS_MAX,
  MAX_PRODUCTS_MIN,
  PAGE_SIZE_CODE,
  PAGE_SIZES,
  sentValue,
  settingOf,
  STEP,
  STYLE_CODE,
  STYLES,
  type ListingAnswer,
  type ListingSetting,
} from './types.ts';

const P = 'storefront-listing-settings';
type Draft = Readonly<Record<string, string>>;

const toDraft = (answer: ListingAnswer): Draft =>
  Object.fromEntries(CODES.map((code) => [code, settingOf(answer, code).value]));
/** Changes with each setting's own version; the sum only tells the form that one moved. */
const versionOf = (answer: ListingAnswer) =>
  CODES.reduce((sum, code) => sum + settingOf(answer, code).version, 0);

async function reload(): Promise<ListingAnswer | null> {
  const fresh = await callApi<unknown>('GET', LISTING_PATH);
  return fresh.ok ? listingAnswerOf(fresh.body) : null;
}

const comparable = (code: string, typed: string): string => sentValue(code, typed) ?? typed.trim();

/**
 * Settings › Storefront › Product listings (lazy load, phase 2): how the buyer site's product
 * lists load more products (numbered pages, a Load more button, or automatically on scroll), how
 * many per load, how many automatic loads come before the button, and the cap on one page. One
 * save writes every changed setting with the version the admin saw, all or nothing.
 */
export function ListingPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: ListingAnswer;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const chrome = useSettingsChrome();
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const sentForReview = useSentForReview();

  const labelOf = (code: string): string => t(`${P}.field.${code}.label`);
  const shown = (code: string, value: string): string =>
    code === STYLE_CODE ? t(`${P}.style.${value}`) : value;

  const form = useSettingsForm<ListingAnswer, Draft>({
    initial,
    toDraft,
    versionOf,
    reload,
    changes: (saved, draft): readonly FieldChange[] => {
      const before = toDraft(saved);
      return CODES.filter(
        (code) => comparable(code, draft[code]!) !== comparable(code, before[code]!),
      ).map((code) => ({
        key: code,
        label: labelOf(code),
        saved: shown(code, before[code]!),
        yours: shown(code, draft[code]!.trim()),
      }));
    },
  });
  const baseline = form.theirs ?? form.saved;
  const baseDraft = toDraft(baseline);
  const moved = (code: string) =>
    comparable(code, form.draft[code]!) !== comparable(code, baseDraft[code]!);
  const style = form.draft[STYLE_CODE];
  const autoOn = style === 'auto';
  const maxOn = style !== 'numbered';
  /** A field the chosen style does not use is greyed out, so it can never block a save. */
  const usedBy = (code: string) =>
    code === AUTO_LOADS_CODE ? autoOn : code === MAX_PRODUCTS_CODE ? maxOn : true;
  const failing: readonly string[] = CODES.filter(
    (code) => usedBy(code) && moved(code) && sentValue(code, form.draft[code]!) === null,
  );
  const live = useLiveErrors<string>(failing);
  const count = canManage ? form.count : 0;
  const reviewed = CODES.some((code) => settingOf(form.saved, code).review?.reviewed === true);

  const setValue = (code: string, value: string) =>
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
      return;
    }
    const sent = reviewed ? trimmedNote(note) : null;
    if (reviewed && sent === null) {
      setNoteError('required');
      return;
    }
    setNoteError(null);
    const result = await form.run(async (): Promise<SaveResult<ListingAnswer>> => {
      const latest = form.theirs ?? form.saved;
      const changes = CODES.flatMap((code) => {
        const value = sentValue(code, form.draft[code]!);
        const row = settingOf(latest, code);
        return value === null || value === row.value
          ? []
          : [{ code, value, expectedVersion: row.version }];
      });
      const answer = await callApi<{
        settings: readonly (ListingSetting & { request?: unknown })[];
      }>('PUT', LISTING_PATH, { changes, ...(sent === null ? {} : { note: sent }) }, csrfToken);
      if (answer.ok) {
        const changed = answer.body.settings.map(({ request, ...row }) => {
          sentForReview({ request });
          return row;
        });
        const codes = new Set(changed.map((row) => row.code));
        const rest = latest.settings.filter((row) => !codes.has(row.code));
        return { status: 'saved', saved: { settings: [...rest, ...changed] } };
      }
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      else if (isNoteFailure(answer.failure)) setNoteError('rejected');
      else if (listingProblemOf(answer.failure) === 'conflict') return { status: 'conflict' };
      else setProblem(listingProblemOf(answer.failure));
      return { status: 'failed' };
    });
    if (result.status === 'saved') {
      setNote('');
      live.reset();
      toast.success(t(`${P}.saved`));
    } else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  const errorOf = (code: string): string | undefined =>
    live.has(code)
      ? t(`${P}.error.${code}`, {
          min: MAX_PRODUCTS_MIN,
          max: MAX_PRODUCTS_MAX,
          step: STEP,
          autoMax: AUTO_LOADS_MAX,
        })
      : undefined;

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

  const lastVersion = Math.max(...CODES.map((code) => settingOf(form.saved, code).version));

  return (
    <SettingsPage
      title={t(`${P}.title`)}
      lastChanged={{
        text: lastVersion === 0 ? t(`${P}.version-defaults`) : t(`${P}.changed-before`),
      }}
      banner={
        <div className="flex flex-col gap-3">
          <StorefrontTabs active="listings" />
          {banners}
        </div>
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
      <SettingsSection title={t(`${P}.section.loading`)} description={t(`${P}.intro`)}>
        <div className="px-5 py-4">
          <RadioGroup
            legend={labelOf(STYLE_CODE)}
            name={STYLE_CODE}
            value={form.draft[STYLE_CODE]!}
            disabled={!canManage}
            onChange={(style) => setValue(STYLE_CODE, style)}
            options={STYLES.map((style) => ({
              value: style,
              label: t(`${P}.style.${style}`),
              help: t(`${P}.style.help.${style}`),
            }))}
          />
        </div>
        <SettingRow
          settingId={PAGE_SIZE_CODE}
          label={labelOf(PAGE_SIZE_CODE)}
          help={t(`${P}.field.${PAGE_SIZE_CODE}.help`)}
          changed={moved(PAGE_SIZE_CODE)}
          disabled={!canManage}
        >
          <SettingSelect
            name={PAGE_SIZE_CODE}
            className="md:max-w-48"
            value={form.draft[PAGE_SIZE_CODE]}
            onChange={(event) => setValue(PAGE_SIZE_CODE, event.target.value)}
            options={PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))}
          />
        </SettingRow>
        <SettingRow
          id={`setting-${AUTO_LOADS_CODE}`}
          settingId={AUTO_LOADS_CODE}
          label={labelOf(AUTO_LOADS_CODE)}
          help={t(`${P}.field.${AUTO_LOADS_CODE}.${autoOn ? 'help' : 'help-off'}`)}
          error={errorOf(AUTO_LOADS_CODE)}
          changed={moved(AUTO_LOADS_CODE)}
          disabled={!canManage || !autoOn}
        >
          <SettingInput
            name={AUTO_LOADS_CODE}
            dir="ltr"
            autoComplete="off"
            inputMode="numeric"
            maxLength={2}
            className="md:max-w-32"
            value={form.draft[AUTO_LOADS_CODE]}
            onChange={(event) => setValue(AUTO_LOADS_CODE, event.target.value)}
            onBlur={() => live.touch(AUTO_LOADS_CODE)}
          />
        </SettingRow>
        <SettingRow
          id={`setting-${MAX_PRODUCTS_CODE}`}
          settingId={MAX_PRODUCTS_CODE}
          label={labelOf(MAX_PRODUCTS_CODE)}
          help={t(`${P}.field.${MAX_PRODUCTS_CODE}.${maxOn ? 'help' : 'help-off'}`)}
          error={errorOf(MAX_PRODUCTS_CODE)}
          changed={moved(MAX_PRODUCTS_CODE)}
          disabled={!canManage || !maxOn}
        >
          <SettingInput
            name={MAX_PRODUCTS_CODE}
            dir="ltr"
            autoComplete="off"
            inputMode="numeric"
            maxLength={3}
            className="md:max-w-32"
            value={form.draft[MAX_PRODUCTS_CODE]}
            onChange={(event) => setValue(MAX_PRODUCTS_CODE, event.target.value)}
            onBlur={() => live.touch(MAX_PRODUCTS_CODE)}
          />
        </SettingRow>
      </SettingsSection>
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
