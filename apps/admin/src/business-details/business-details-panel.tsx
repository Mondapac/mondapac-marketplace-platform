'use client';

import {
  Banner,
  SaveBar,
  SettingInput,
  SettingRow,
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
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import {
  isNoteFailure,
  ReviewNoteField,
  trimmedNote,
  useSentForReview,
} from '../shared/review-note.tsx';
import { businessDetailsProblemOf } from './errors.ts';
import {
  ABN_CODE,
  abnShown,
  BUSINESS_DETAILS_PATH,
  businessDetailsAnswerOf,
  CITY_CODE,
  CODES,
  COUNTRY_CODE,
  LEGAL_NAME_CODE,
  POSTCODE_CODE,
  sentValueOf,
  settingOf,
  shownOf,
  STATE_CODE,
  STREET_CODE,
  TEXT_MAX,
  TRADING_NAME_CODE,
  type BusinessDetailsAnswer,
  type BusinessSetting,
  type Code,
} from './types.ts';

const P = 'business-details';
type Draft = Readonly<Record<Code, string>>;

/** The text boxes hold what an admin reads (none is an empty box, the ABN in groups). */
const toDraft = (answer: BusinessDetailsAnswer): Draft =>
  Object.fromEntries(
    CODES.map((code) => {
      const stored = settingOf(answer, code).value;
      return [code, code === ABN_CODE ? abnShown(stored) : shownOf(stored)];
    }),
  ) as Draft;
/** Changes with each field's own version; the sum only tells the form that one moved. */
const versionOf = (answer: BusinessDetailsAnswer) =>
  CODES.reduce((sum, code) => sum + settingOf(answer, code).version, 0);

async function reload(): Promise<BusinessDetailsAnswer | null> {
  const fresh = await callApi<unknown>('GET', BUSINESS_DETAILS_PATH);
  return fresh.ok ? businessDetailsAnswerOf(fresh.body) : null;
}

/** The value the API holds for a draft entry, to tell whether it moved. */
const comparable = (code: Code, typed: string): string => sentValueOf(code, typed) ?? typed.trim();

/** How each box is laid out: its keyboard, writing direction and width. */
const INPUTS: Readonly<
  Record<
    Code,
    {
      readonly dir?: 'ltr' | 'auto';
      readonly inputMode?: 'numeric' | 'text';
      readonly autoComplete: string;
      /** Only where the API's rule is a fixed count; text fields report a long paste instead. */
      readonly maxLength?: number;
      readonly className?: string;
    }
  >
> = {
  [LEGAL_NAME_CODE]: { dir: 'auto', autoComplete: 'organization' },
  [TRADING_NAME_CODE]: { dir: 'auto', autoComplete: 'off' },
  [ABN_CODE]: {
    dir: 'ltr',
    inputMode: 'numeric',
    autoComplete: 'off',
    maxLength: 14,
    className: 'md:max-w-48',
  },
  [STREET_CODE]: { dir: 'auto', autoComplete: 'street-address' },
  [CITY_CODE]: { dir: 'auto', autoComplete: 'address-level2' },
  [STATE_CODE]: { dir: 'auto', autoComplete: 'address-level1', className: 'md:max-w-48' },
  [POSTCODE_CODE]: {
    dir: 'ltr',
    autoComplete: 'postal-code',
    maxLength: 12,
    className: 'md:max-w-32 uppercase',
  },
  [COUNTRY_CODE]: {
    dir: 'ltr',
    autoComplete: 'country',
    maxLength: 2,
    className: 'md:max-w-20 uppercase',
  },
};

const SECTIONS: readonly { readonly id: 'company' | 'address'; readonly codes: readonly Code[] }[] =
  [
    { id: 'company', codes: [LEGAL_NAME_CODE, TRADING_NAME_CODE, ABN_CODE] },
    { id: 'address', codes: [STREET_CODE, CITY_CODE, STATE_CODE, POSTCODE_CODE, COUNTRY_CODE] },
  ];

/** The message key of each field (labels, help and error under `business-details.field.<key>`). */
const KEY: Readonly<Record<Code, string>> = {
  [LEGAL_NAME_CODE]: 'legal-name',
  [TRADING_NAME_CODE]: 'trading-name',
  [ABN_CODE]: 'abn',
  [STREET_CODE]: 'street',
  [CITY_CODE]: 'city',
  [STATE_CODE]: 'state',
  [POSTCODE_CODE]: 'postcode',
  [COUNTRY_CODE]: 'country',
};

/**
 * Settings › General › Business details (footer management phase 4, owner decision Q4): the one
 * place the company's legal name, trading name, ABN and address are kept. The storefront footer's
 * company line, the search engines' organisation data and the mail footer read them. One save
 * writes every changed field with the version the admin saw, all or nothing; the answer drives the
 * screen. A stale version keeps the draft and compares it with what is saved now.
 */
export function BusinessDetailsPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: BusinessDetailsAnswer;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const chrome = useSettingsChrome();
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const sentForReview = useSentForReview();
  // Every change asks for a fresh two-step code (settings.business-details.change).
  const guarded = useGuardedCall();

  const labelOf = (code: Code): string => t(`${P}.field.${KEY[code]}.label`);
  const shown = (value: string) => (value === '' ? t(`${P}.not-set`) : value);

  const form = useSettingsForm<BusinessDetailsAnswer, Draft>({
    initial,
    toDraft,
    versionOf,
    reload,
    changes: (saved, draft): readonly FieldChange[] => {
      const before = toDraft(saved);
      return CODES.filter(
        (code) => comparable(code, draft[code]) !== comparable(code, before[code]),
      ).map((code) => ({
        key: code,
        label: labelOf(code),
        saved: shown(before[code]),
        yours: shown(draft[code].trim()),
      }));
    },
  });
  // After a conflict the versions to send are those saved now.
  const baseline = form.theirs ?? form.saved;
  const baseDraft = toDraft(baseline);
  const moved = (code: Code) =>
    comparable(code, form.draft[code]) !== comparable(code, baseDraft[code]);
  /** Boxes the page refuses before a save: only those that changed. */
  const failing: readonly Code[] = CODES.filter(
    (code) => moved(code) && sentValueOf(code, form.draft[code]) === null,
  );
  const live = useLiveErrors<Code>(failing);
  const count = canManage ? form.count : 0;
  const reviewed = CODES.some((code) => settingOf(form.saved, code).review?.reviewed === true);

  const setValue = (code: Code, value: string) =>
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
    const result = await form.run(async (): Promise<SaveResult<BusinessDetailsAnswer>> => {
      const latest = form.theirs ?? form.saved;
      const changes = CODES.flatMap((code) => {
        const value = sentValueOf(code, form.draft[code]);
        const row = settingOf(latest, code);
        return value === null || value === row.value
          ? []
          : [{ code, value, expectedVersion: row.version }];
      });
      const answer = await guarded<{
        settings: readonly (BusinessSetting & { request?: unknown })[];
      }>(
        'PUT',
        BUSINESS_DETAILS_PATH,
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
      else if (businessDetailsProblemOf(answer.failure) === 'conflict')
        return { status: 'conflict' };
      else setProblem(businessDetailsProblemOf(answer.failure));
      return { status: 'failed' };
    });
    if (result.status === 'saved') {
      setNote('');
      live.reset();
      toast.success(t(`${P}.saved`));
    } else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  const errorOf = (code: Code): string | undefined =>
    live.has(code) ? t(`${P}.field.${KEY[code]}.error`, { max: TEXT_MAX[code] ?? 0 }) : undefined;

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
      {SECTIONS.map((section) => (
        <SettingsSection
          key={section.id}
          title={t(`${P}.section.${section.id}.title`)}
          description={t(`${P}.section.${section.id}.intro`)}
        >
          {section.codes.map((code) => {
            const input = INPUTS[code];
            return (
              <SettingRow
                key={code}
                id={`setting-${code}`}
                settingId={code}
                label={labelOf(code)}
                help={t(`${P}.field.${KEY[code]}.help`)}
                error={errorOf(code)}
                changed={moved(code)}
                disabled={!canManage}
              >
                <SettingInput
                  name={code}
                  dir={input.dir}
                  autoComplete={input.autoComplete}
                  inputMode={input.inputMode}
                  maxLength={input.maxLength}
                  className={input.className}
                  value={form.draft[code]}
                  onChange={(event) => setValue(code, event.target.value)}
                  onBlur={() => live.touch(code)}
                />
              </SettingRow>
            );
          })}
        </SettingsSection>
      ))}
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
