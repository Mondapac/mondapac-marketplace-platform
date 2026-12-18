'use client';

import {
  Banner,
  SaveBar,
  SettingSwitch,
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
import { StorefrontTabs } from '../appearance/storefront-tabs.tsx';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import {
  isNoteFailure,
  ReviewNoteField,
  trimmedNote,
  useSentForReview,
} from '../shared/review-note.tsx';
import { socialMediaProblemOf } from './errors.ts';
import {
  ABN_CODE,
  abnShown,
  abnValueOf,
  CODES,
  enabledCode,
  NETWORKS,
  NONE,
  SOCIAL_MEDIA_PATH,
  settingOf,
  shownOf,
  socialMediaAnswerOf,
  urlCode,
  urlValueOf,
  type Network,
  type SocialMediaAnswer,
  type SocialMediaSetting,
} from './types.ts';

const P = 'social-media-settings';
type Draft = Readonly<Record<string, string>>;

/** The text boxes hold what an admin reads; switches hold `off` or `on`. */
const toDraft = (answer: SocialMediaAnswer): Draft =>
  Object.fromEntries(
    CODES.map((code) => {
      const stored = settingOf(answer, code).value;
      return [
        code,
        code === ABN_CODE ? abnShown(stored) : code.endsWith('-url') ? shownOf(stored) : stored,
      ];
    }),
  );
/** Changes with each setting's own version; the sum only tells the form that one moved. */
const versionOf = (answer: SocialMediaAnswer) =>
  CODES.reduce((sum, code) => sum + settingOf(answer, code).version, 0);

async function reload(): Promise<SocialMediaAnswer | null> {
  const fresh = await callApi<unknown>('GET', SOCIAL_MEDIA_PATH);
  return fresh.ok ? socialMediaAnswerOf(fresh.body) : null;
}

const networkOfUrlCode = (code: string): Network | null =>
  NETWORKS.find((network) => urlCode(network) === code) ?? null;

/** The draft's value as the API takes it, or null when it is not allowed. */
function sentValue(code: string, typed: string): string | null {
  if (code === ABN_CODE) return abnValueOf(typed);
  const network = networkOfUrlCode(code);
  if (network !== null) return urlValueOf(network, typed);
  return typed;
}

/** The value the API holds for a draft entry, to tell whether it moved. */
const comparable = (code: string, typed: string): string => sentValue(code, typed) ?? typed.trim();

/**
 * Settings › Storefront › Social media (footer pages, phase 4; a Storefront tab since 18 Dec 2026): for each network a switch and a
 * link, and the company ABN. The buyer site's footer shows a network only when its switch is on
 * and it has a link, and hides the whole row of icons when none qualifies. One save writes every
 * changed setting with the version the admin saw, all or nothing; the answer drives the screen. A
 * stale version keeps the draft and compares it with what is saved now.
 */
export function SocialMediaPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: SocialMediaAnswer;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const chrome = useSettingsChrome();
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const sentForReview = useSentForReview();

  const labelOf = (code: string): string => {
    const network = NETWORKS.find((n) => enabledCode(n) === code || urlCode(n) === code);
    if (code === ABN_CODE) return t(`${P}.abn.label`);
    const name = t(`${P}.network.${network}`);
    return code.endsWith('-enabled')
      ? t(`${P}.enabled.label`, { network: name })
      : t(`${P}.url.label`, { network: name });
  };
  const shown = (code: string, value: string) => {
    if (code.endsWith('-enabled')) return t(`${P}.enabled.${value}`);
    return value === '' ? t(`${P}.not-set`) : value;
  };

  const form = useSettingsForm<SocialMediaAnswer, Draft>({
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
  // After a conflict the versions to send are those saved now.
  const baseline = form.theirs ?? form.saved;
  const baseDraft = toDraft(baseline);
  const moved = (code: string) =>
    comparable(code, form.draft[code]!) !== comparable(code, baseDraft[code]!);
  /** Text boxes the page refuses before a save: only those that changed. */
  const failing: readonly string[] = CODES.filter(
    (code) =>
      !code.endsWith('-enabled') && moved(code) && sentValue(code, form.draft[code]!) === null,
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
    const result = await form.run(async (): Promise<SaveResult<SocialMediaAnswer>> => {
      const latest = form.theirs ?? form.saved;
      const changes = CODES.flatMap((code) => {
        const value = sentValue(code, form.draft[code]!);
        const row = settingOf(latest, code);
        return value === null || value === row.value
          ? []
          : [{ code, value, expectedVersion: row.version }];
      });
      const answer = await callApi<{
        settings: readonly (SocialMediaSetting & { request?: unknown })[];
      }>(
        'PUT',
        SOCIAL_MEDIA_PATH,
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
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      else if (isNoteFailure(answer.failure)) setNoteError('rejected');
      else if (socialMediaProblemOf(answer.failure) === 'conflict') return { status: 'conflict' };
      else setProblem(socialMediaProblemOf(answer.failure));
      return { status: 'failed' };
    });
    if (result.status === 'saved') {
      setNote('');
      live.reset();
      toast.success(t(`${P}.saved`));
    } else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  const errorOf = (code: string): string | undefined => {
    if (!live.has(code)) return undefined;
    if (code === ABN_CODE) return t(`${P}.error.abn`);
    const network = networkOfUrlCode(code);
    return t(`${P}.error.url`, { network: t(`${P}.network.${network}`) });
  };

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
  const savedDraft = toDraft(form.saved);

  return (
    <SettingsPage
      title={t(`${P}.title`)}
      lastChanged={{
        text: lastVersion === 0 ? t(`${P}.version-defaults`) : t(`${P}.changed-before`),
      }}
      banner={
        <div className="flex flex-col gap-3">
          <StorefrontTabs active="social-media" />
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
      {NETWORKS.map((network, index) => {
        const on = enabledCode(network);
        const link = urlCode(network);
        const name = t(`${P}.network.${network}`);
        const withoutLink =
          form.draft[on] === 'on' && urlValueOf(network, form.draft[link]!) === NONE;
        return (
          <SettingsSection
            key={network}
            title={name}
            description={index === 0 ? t(`${P}.intro`) : undefined}
          >
            <SettingRow
              settingId={on}
              label={t(`${P}.enabled.label`, { network: name })}
              help={withoutLink ? t(`${P}.enabled.needs-link`) : t(`${P}.enabled.help`)}
              changed={form.draft[on] !== savedDraft[on]}
              disabled={!canManage}
            >
              <SettingSwitch
                name={on}
                onText={t(`${P}.enabled.on`)}
                offText={t(`${P}.enabled.off`)}
                checked={form.draft[on] === 'on'}
                onCheckedChange={(checked) => setValue(on, checked ? 'on' : 'off')}
              />
            </SettingRow>
            <SettingRow
              id={`setting-${link}`}
              settingId={link}
              label={t(`${P}.url.label`, { network: name })}
              help={t(`${P}.url.help`, { host: network })}
              error={errorOf(link)}
              changed={moved(link)}
              disabled={!canManage}
            >
              <SettingInput
                name={link}
                type="url"
                dir="ltr"
                autoComplete="off"
                inputMode="url"
                maxLength={300}
                placeholder={t(`${P}.url.placeholder`)}
                value={form.draft[link]}
                onChange={(event) => setValue(link, event.target.value)}
                onBlur={() => live.touch(link)}
              />
            </SettingRow>
          </SettingsSection>
        );
      })}
      <SettingsSection title={t(`${P}.section.abn`)} description={t(`${P}.abn.intro`)}>
        <SettingRow
          id={`setting-${ABN_CODE}`}
          settingId={ABN_CODE}
          label={t(`${P}.abn.label`)}
          help={t(`${P}.abn.help`)}
          error={errorOf(ABN_CODE)}
          changed={moved(ABN_CODE)}
          disabled={!canManage}
        >
          <SettingInput
            name={ABN_CODE}
            dir="ltr"
            autoComplete="off"
            inputMode="numeric"
            maxLength={14}
            className="md:max-w-48"
            placeholder="12 345 678 901"
            value={form.draft[ABN_CODE]}
            onChange={(event) => setValue(ABN_CODE, event.target.value)}
            onBlur={() => live.touch(ABN_CODE)}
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
