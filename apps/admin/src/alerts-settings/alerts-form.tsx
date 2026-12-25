'use client';

import {
  Banner,
  SaveBar,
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
import { useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { historyOf } from '../reviews-settings/types.ts';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import {
  isNoteFailure,
  ReviewNoteField,
  trimmedNote,
  useSentForReview,
} from '../shared/review-note.tsx';
import { SettingHistoryCards } from '../shared/setting-history-cards.tsx';
import { listingProblemOf } from '../storefront-listing/errors.ts';
import {
  alertsAnswerOf,
  NUMBER_BOUNDS,
  sentValue,
  settingOf,
  type AlertsAnswer,
  type AlertsSetting,
} from './types.ts';

/** The texts both pages share: errors, history, the review note. */
const SHARED = 'alerts-settings';
type Draft = Readonly<Record<string, string>>;

/** What a page's rows need of the form. */
export interface AlertsFields {
  readonly value: (code: string) => string;
  readonly set: (code: string, value: string) => void;
  readonly touch: (code: string) => void;
  /** The `SettingRow` props of a setting: its name, help, error and state. */
  readonly row: (code: string) => {
    readonly id: string;
    readonly settingId: string;
    readonly label: string;
    readonly help: string;
    readonly error: string | undefined;
    readonly changed: boolean;
    readonly disabled: boolean;
  };
  readonly disabled: boolean;
}

const comparable = (code: string, typed: string): string => sentValue(code, typed) ?? typed.trim();

/**
 * The form of the Order alerts and Admin alerts settings pages: one save writes every changed
 * setting with the version the admin saw, all or nothing; a stale version keeps the draft and
 * compares it with what is saved now. Below the rows, the history of each setting.
 */
export function AlertsForm({
  page,
  path,
  codes,
  initial,
  canManage,
  csrfToken,
  shown,
  onSaved,
  children,
}: {
  /** The page's own texts in the messages: `<page>.title`, `<page>.field.<code>.label`, ... */
  readonly page: string;
  readonly path: string;
  readonly codes: readonly string[];
  readonly initial: AlertsAnswer;
  readonly canManage: boolean;
  readonly csrfToken: string;
  /** A stored value as the page words it. */
  readonly shown: (code: string, value: string) => string;
  readonly onSaved?: () => void;
  readonly children: (fields: AlertsFields) => ReactNode;
}) {
  const t = useTranslations();
  // messages: order-alerts-settings, admin-alerts-settings
  const tp = useTranslations(page);
  const chrome = useSettingsChrome();
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const sentForReview = useSentForReview();

  const labelOf = (code: string): string => tp(`field.${code}.label`);
  const toDraft = (answer: AlertsAnswer): Draft =>
    Object.fromEntries(codes.map((code) => [code, settingOf(answer, code).value]));
  /** Changes with each setting's own version; the sum only tells the form that one moved. */
  const versionOf = (answer: AlertsAnswer) =>
    codes.reduce((sum, code) => sum + settingOf(answer, code).version, 0);

  const form = useSettingsForm<AlertsAnswer, Draft>({
    initial,
    toDraft,
    versionOf,
    reload: async () => {
      const fresh = await callApi<unknown>('GET', path);
      return fresh.ok ? alertsAnswerOf(fresh.body) : null;
    },
    changes: (saved, draft): readonly FieldChange[] => {
      const before = toDraft(saved);
      return codes
        .filter((code) => comparable(code, draft[code]!) !== before[code])
        .map((code) => ({
          key: code,
          label: labelOf(code),
          saved: shown(code, before[code]!),
          yours: shown(code, draft[code]!.trim()),
        }));
    },
  });
  const baseline = toDraft(form.theirs ?? form.saved);
  const moved = (code: string) => comparable(code, form.draft[code]!) !== baseline[code];
  const failing = codes.filter(
    (code) => moved(code) && sentValue(code, form.draft[code]!) === null,
  );
  const live = useLiveErrors<string>(failing);
  const count = canManage ? form.count : 0;
  const reviewed = codes.some((code) => settingOf(form.saved, code).review?.reviewed === true);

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
    const result = await form.run(async (): Promise<SaveResult<AlertsAnswer>> => {
      const latest = form.theirs ?? form.saved;
      const changes = codes.flatMap((code) => {
        const value = sentValue(code, form.draft[code]!);
        const row = settingOf(latest, code);
        return value === null || value === row.value
          ? []
          : [{ code, value, expectedVersion: row.version }];
      });
      const answer = await callApi<{
        settings: readonly (AlertsSetting & { request?: unknown })[];
      }>('PUT', path, { changes, ...(sent === null ? {} : { note: sent }) }, csrfToken);
      if (answer.ok) {
        const changed = answer.body.settings.map(({ request, ...row }) => {
          sentForReview({ request });
          return row;
        });
        const written = new Set(changed.map((row) => row.code));
        const rest = latest.settings.filter((row) => !written.has(row.code));
        return { status: 'saved', saved: { settings: [...rest, ...changed] } };
      }
      const failure = listingProblemOf(answer.failure);
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      else if (isNoteFailure(answer.failure)) setNoteError('rejected');
      else if (failure === 'conflict') return { status: 'conflict' };
      else setProblem(failure);
      return { status: 'failed' };
    });
    if (result.status === 'saved') {
      setNote('');
      live.reset();
      toast.success(t(`${SHARED}.saved`));
      onSaved?.();
    } else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  const errorOf = (code: string): string | undefined =>
    live.has(code) ? t(`${SHARED}.number`, NUMBER_BOUNDS[code]) : undefined;

  const banners = [
    canManage ? null : (
      <Banner key="read-only" tone="info">
        {t(`${SHARED}.read-only`)}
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
        {t(`${SHARED}.error.${problem}`)}
      </Banner>
    ),
  ].filter((node) => node !== null);

  const fields: AlertsFields = {
    value: (code) => form.draft[code]!,
    set: (code, value) => form.setDraft((current) => ({ ...current, [code]: value })),
    touch: (code) => live.touch(code),
    row: (code) => ({
      id: `setting-${code}`,
      settingId: code,
      label: labelOf(code),
      help: tp(`field.${code}.help`, NUMBER_BOUNDS[code]),
      error: errorOf(code),
      changed: moved(code),
      disabled: !canManage,
    }),
    disabled: !canManage,
  };

  return (
    <SettingsPage
      title={tp('title')}
      lastChanged={{
        text: t(`${SHARED}.${versionOf(form.saved) === 0 ? 'never-changed' : 'changed-before'}`),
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
      {children(fields)}
      {reviewed && canManage ? (
        <SettingsSection title={t(`${SHARED}.review-section`)}>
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
      <SettingsSection title={t(`${SHARED}.history`)}>
        <SettingHistoryCards
          path={`${path}/history`}
          codes={codes}
          labelOf={labelOf}
          valueOf={(code, value) =>
            value === null ? t(`${SHARED}.launch-value`) : shown(code, value)
          }
          parse={historyOf}
          reloadKey={versionOf(form.saved)}
        />
      </SettingsSection>
    </SettingsPage>
  );
}
