'use client';

import {
  Badge,
  Banner,
  CheckboxRow,
  DataList,
  SaveBar,
  SettingSwitch,
  SettingInput,
  SettingRow,
  SettingSelect,
  SettingsErrorSummary,
  SettingsPage,
  SettingsSection,
  SettingsViewOnlyBanner,
  toast,
  useLiveErrors,
  useSettingsForm,
  type DataListRow,
  type FieldChange,
  type SaveResult,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { listText } from '../shared/intl.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { SettingsConflictView } from './conflict-view.tsx';
import { useChangeHistory } from './last-changed.tsx';
import type { NUMBER_KEYS } from './seller-assistant-types.ts';
import {
  SELLER_ASSISTANT_HISTORY_PATH,
  SELLER_ASSISTANT_SETTINGS_PATH,
  SELLER_BOUNDS,
  SELLER_FEATURES,
  SELLER_RETENTIONS,
  sellerFormOf,
  sellerProblemOf,
  sellerRefusedFields,
  sellerSettingsOf,
  switchesOff,
  type SellerAssistantForm,
  type SellerAssistantSettings,
  type SellerAssistantSettingsAnswer,
  type SellerFieldKey,
  type SellerFeature,
} from './seller-assistant-types.ts';

// Settings › AI › Seller assistant (seller assistant phase 0, PR 3; design section 13): the
// Market's switch, the rate and file limits, the features and how long text is kept. Which plans
// have the assistant and how much they may use is set in Memberships › Plans, not here.

const P = 'settings.seller-assistant';
const rowId = (key: SellerFieldKey) => `setting-seller-assistant-${key}`;
type Translate = ReturnType<typeof useTranslations>;

const LABEL: Record<Exclude<keyof SellerAssistantForm, 'reason'>, string> = {
  enabled: 'enabled.label',
  userMessagesPer10Minutes: 'user-rate.label',
  sellerFilesPerHour: 'files-per-hour.label',
  liveChangeSetsPerSeller: 'change-sets.label',
  maxRowsPerFile: 'rows-per-file.label',
  features: 'features.label',
  retention: 'retention.label',
};
const FIELD_LABEL: Record<SellerFieldKey, string> = {
  userMessagesPer10Minutes: 'user-rate.label',
  sellerFilesPerHour: 'files-per-hour.label',
  liveChangeSetsPerSeller: 'change-sets.label',
  maxRowsPerFile: 'rows-per-file.label',
  reason: 'reason.label',
};

function shownValue(
  key: keyof typeof LABEL,
  form: SellerAssistantForm,
  t: Translate,
  locale: string,
): string {
  if (key === 'enabled') return t(`${P}.status.${form.enabled ? 'on' : 'off'}`);
  if (key === 'features') {
    return form.features.length === 0
      ? t(`${P}.features.none`)
      : listText(
          form.features.map((feature) => t(`${P}.features.${feature}`)),
          locale,
        );
  }
  if (key === 'retention') return t(`${P}.retention.${form.retention}`);
  return form[key].trim();
}

function changesOf(
  saved: SellerAssistantSettingsAnswer,
  draft: SellerAssistantForm,
  t: Translate,
  locale: string,
): readonly FieldChange[] {
  const baseline = sellerFormOf(saved.settings);
  return (Object.keys(LABEL) as (keyof typeof LABEL)[])
    .filter((key) => shownValue(key, draft, t, locale) !== shownValue(key, baseline, t, locale))
    .map((key) => ({
      key,
      label: t(`${P}.${LABEL[key]}`),
      saved: shownValue(key, baseline, t, locale),
      yours: shownValue(key, draft, t, locale),
    }));
}

const toDraft = (answer: SellerAssistantSettingsAnswer) => sellerFormOf(answer.settings);
const versionOf = (answer: SellerAssistantSettingsAnswer) => answer.version;
async function reload(): Promise<SellerAssistantSettingsAnswer | null> {
  const fresh = await callApi<SellerAssistantSettingsAnswer>('GET', SELLER_ASSISTANT_SETTINGS_PATH);
  return fresh.ok ? fresh.body : null;
}

export function SellerAssistantSettingsPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: SellerAssistantSettingsAnswer;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const guarded = useGuardedCall();
  const [refusedKeys, setRefusedKeys] = useState<readonly SellerFieldKey[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [refusals, setRefusals] = useState(0);
  const settings = useSettingsForm<SellerAssistantSettingsAnswer, SellerAssistantForm>({
    initial,
    toDraft,
    versionOf,
    reload,
    changes: (saved, draft) => changesOf(saved, draft, t, locale),
  });
  const answer = settings.saved;
  const changeHistory = useChangeHistory(answer.lastChanged, SELLER_ASSISTANT_HISTORY_PATH);
  const form = settings.draft;
  const changedKeys = settings.changes.map((change) => change.key);
  const changed = (key: string) => changedKeys.includes(key);
  const offNow = switchesOff(answer.settings, form);
  const checkedNow = sellerSettingsOf(answer.settings, form);
  const live = useLiveErrors<SellerFieldKey>(checkedNow.ok ? [] : checkedNow.invalid);
  const invalid: readonly SellerFieldKey[] = [
    ...live.shown,
    ...refusedKeys.filter((key) => !live.shown.includes(key)),
  ];
  const set = <K extends keyof SellerAssistantForm>(key: K, value: SellerAssistantForm[K]) => {
    settings.setDraft((current) => ({ ...current, [key]: value }));
    setRefusedKeys((current) => current.filter((name) => name !== key));
  };
  const leave = (key: SellerFieldKey) => live.touch(key);
  const errorOf = (key: SellerFieldKey) =>
    invalid.includes(key) ? t(`${P}.invalid.${key}`, SELLER_BOUNDS[key]) : undefined;
  const toggleFeature = (feature: SellerFeature, on: boolean) =>
    set(
      'features',
      SELLER_FEATURES.filter((item) => (item === feature ? on : form.features.includes(item))),
    );

  async function submit() {
    setProblem(null);
    const check = sellerSettingsOf(answer.settings, form);
    if (!check.ok) {
      live.attempt();
      setProblem('fix');
      return;
    }
    setRefusedKeys([]);
    const result = await settings.run(
      async (expectedVersion): Promise<SaveResult<SellerAssistantSettingsAnswer>> => {
        // Any change but switching off asks for the admin's two-step code in place.
        const reply = await guarded<SellerAssistantSettingsAnswer>(
          'PUT',
          SELLER_ASSISTANT_SETTINGS_PATH,
          {
            expectedVersion,
            settings: check.settings,
            ...(check.reason === null ? {} : { reason: check.reason }),
          },
          csrfToken,
        );
        if (reply.ok) return { status: 'saved', saved: reply.body };
        if (isStepUpCancelled(reply)) return { status: 'failed' };
        if (reply.failure.status === 401) window.location.assign('/session-ended');
        else if (reply.failure.code === 'assistant.conflict') return { status: 'conflict' };
        else {
          const refused = sellerRefusedFields(reply.failure);
          setRefusedKeys(refused);
          if (refused.length > 0) setRefusals((n) => n + 1);
          setProblem(sellerProblemOf(reply.failure));
        }
        return { status: 'failed' };
      },
    );
    if (result.status === 'saved') {
      live.reset();
      toast.success(t(`${P}.saved`));
    } else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  function discard() {
    settings.discard();
    live.reset();
    setRefusedKeys([]);
    setProblem(null);
  }

  const shownProblem = problem === 'fix' ? null : problem;
  const banners = [
    canManage ? null : (
      <SettingsViewOnlyBanner key="read-only" title={t('settings.view-only.title')}>
        {t(`${P}.read-only`)}
      </SettingsViewOnlyBanner>
    ),
    invalid.length === 0 ? null : (
      <SettingsErrorSummary
        key="invalid"
        title={t('settings.errors.title', { count: invalid.length })}
        items={invalid.map((key) => ({
          id: rowId(key),
          label: t(`${P}.${FIELD_LABEL[key]}`),
          reason: errorOf(key),
        }))}
        focusSignal={live.attempts + refusals}
      />
    ),
    settings.theirs === null ? null : (
      <SettingsConflictView
        key="conflict"
        conflictId={settings.conflictId}
        changes={settings.changes}
        winner={settings.theirs.lastChanged}
      />
    ),
    shownProblem === null ? null : (
      <Banner key="problem" tone="critical">
        {t(`${P}.error.${shownProblem}`)}
      </Banner>
    ),
  ].filter((node) => node !== null);
  const frame = {
    title: t(`${P}.title`),
    description: t(`${P}.intro`),
    status:
      answer.version === 0
        ? t(`${P}.version-defaults`)
        : t(`${P}.version`, { version: answer.version }),
    ...(changeHistory.line === undefined ? {} : { lastChanged: changeHistory.line }),
    overlay: changeHistory.drawer,
    banner: banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>,
  };
  const plansNote = <Banner tone="info">{t(`${P}.plans-note`)}</Banner>;

  if (!canManage) {
    return (
      <SettingsPage {...frame}>
        {plansNote}
        <SettingsSection title={t(`${P}.summary.title`)}>
          <div className="px-5 py-4">
            <DataList rows={summaryRows(answer.settings, t, locale)} missing="-" />
          </div>
        </SettingsSection>
      </SettingsPage>
    );
  }

  const numberRow = (key: (typeof NUMBER_KEYS)[number], label: string, help: string) => (
    <SettingRow
      key={key}
      id={rowId(key)}
      label={t(`${P}.${label}.label`)}
      help={t(`${P}.${help}`, SELLER_BOUNDS[key])}
      changed={changed(key)}
      error={errorOf(key)}
    >
      <SettingInput
        name={key}
        inputMode="numeric"
        autoComplete="off"
        className="md:max-w-40"
        value={form[key]}
        onChange={(event) => set(key, event.target.value)}
        onBlur={() => leave(key)}
      />
    </SettingRow>
  );

  return (
    <SettingsPage
      {...frame}
      onSubmit={() => void submit()}
      dirty={changedKeys.length > 0}
      dirtyCount={changedKeys.length}
      leave={{
        title: t('settings.leave.title'),
        message: (info) => t('settings.leave.message', { count: info.count, page: info.page }),
        stay: t('settings.leave.stay'),
        leave: t('settings.leave.leave'),
      }}
      saveBar={
        <SaveBar
          count={changedKeys.length}
          summary={t('settings.bar.summary', { count: changedKeys.length })}
          errorCount={invalid.length}
          errorsSummary={t('settings.bar.errors', { count: invalid.length })}
          saving={settings.saving}
          labels={{
            region: t('settings.bar.region'),
            discard: t('settings.bar.discard'),
            save: t('settings.bar.save'),
            saving: t('settings.bar.saving'),
          }}
          onDiscard={discard}
        />
      }
    >
      {plansNote}
      <SettingsSection title={t(`${P}.section.switch`)}>
        <SettingRow
          label={t(`${P}.enabled.label`)}
          help={t(`${P}.enabled.help`)}
          changed={changed('enabled')}
        >
          <SettingSwitch
            name="enabled"
            onText={t(`${P}.status.on`)}
            offText={t(`${P}.status.off`)}
            checked={form.enabled}
            onCheckedChange={(checked) => set('enabled', checked)}
          />
        </SettingRow>
        {offNow ? (
          <SettingRow
            id={rowId('reason')}
            label={t(`${P}.reason.label`)}
            help={t(`${P}.reason.help`, SELLER_BOUNDS.reason)}
            error={errorOf('reason')}
          >
            <SettingInput
              name="reason"
              autoComplete="off"
              maxLength={SELLER_BOUNDS.reason.max * 2}
              value={form.reason}
              onChange={(event) => set('reason', event.target.value)}
              onBlur={() => leave('reason')}
            />
          </SettingRow>
        ) : null}
      </SettingsSection>

      <SettingsSection title={t(`${P}.section.features`)}>
        <SettingRow
          label={t(`${P}.features.label`)}
          help={t(`${P}.features.help`)}
          changed={changed('features')}
          group
        >
          <div className="flex flex-col gap-2">
            {SELLER_FEATURES.map((feature) => (
              <CheckboxRow
                key={feature}
                name={`feature-${feature}`}
                label={t(`${P}.features.${feature}`)}
                checked={form.features.includes(feature)}
                onChange={(event) => toggleFeature(feature, event.target.checked)}
              />
            ))}
          </div>
        </SettingRow>
      </SettingsSection>

      <SettingsSection title={t(`${P}.section.limits`)}>
        {numberRow('userMessagesPer10Minutes', 'user-rate', 'user-rate.help')}
        {numberRow('sellerFilesPerHour', 'files-per-hour', 'files-per-hour.help')}
        {numberRow('liveChangeSetsPerSeller', 'change-sets', 'change-sets.help')}
        {numberRow('maxRowsPerFile', 'rows-per-file', 'rows-per-file.help')}
      </SettingsSection>

      <SettingsSection title={t(`${P}.section.data`)}>
        <SettingRow
          label={t(`${P}.retention.label`)}
          help={t(`${P}.retention.help`)}
          changed={changed('retention')}
        >
          <SettingSelect
            name="retention"
            options={SELLER_RETENTIONS.map((value) => ({
              value,
              label: t(`${P}.retention.${value}`),
            }))}
            value={form.retention}
            onChange={(event) =>
              set('retention', event.target.value as SellerAssistantForm['retention'])
            }
          />
        </SettingRow>
      </SettingsSection>
    </SettingsPage>
  );
}

function summaryRows(
  settings: SellerAssistantSettings,
  t: Translate,
  locale: string,
): DataListRow[] {
  return [
    {
      label: t(`${P}.enabled.label`),
      value: settings.enabled ? (
        <Badge tone="success">{t(`${P}.status.on`)}</Badge>
      ) : (
        <Badge tone="neutral">{t(`${P}.status.off`)}</Badge>
      ),
    },
    {
      label: t(`${P}.features.label`),
      value:
        settings.features.length === 0
          ? t(`${P}.features.none`)
          : listText(
              settings.features.map((feature) => t(`${P}.features.${feature}`)),
              locale,
            ),
    },
    { label: t(`${P}.user-rate.label`), value: String(settings.userMessagesPer10Minutes) },
    { label: t(`${P}.files-per-hour.label`), value: String(settings.sellerFilesPerHour) },
    { label: t(`${P}.change-sets.label`), value: String(settings.liveChangeSetsPerSeller) },
    { label: t(`${P}.rows-per-file.label`), value: String(settings.maxRowsPerFile) },
    { label: t(`${P}.retention.label`), value: t(`${P}.retention.${settings.retention}`) },
  ];
}
