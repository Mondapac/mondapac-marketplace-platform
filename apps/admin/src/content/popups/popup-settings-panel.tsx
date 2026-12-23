'use client';

import {
  Banner,
  Button,
  Dialog,
  LinkButton,
  SaveBar,
  SettingInput,
  SettingRow,
  SettingSwitch,
  SettingsErrorSummary,
  SettingsPage,
  SettingsSection,
  absoluteTime,
  toast,
  useSettingsForm,
  type FieldChange,
  type SaveResult,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { callApi } from '../../api/client.ts';
import { SettingsConflictView } from '../../settings/conflict-view.tsx';
import { useSettingsChrome } from '../../settings/settings-chrome.ts';
import { useDocumentCommand, type DocumentProblem } from '../document-command.ts';
import {
  POPUPS_OFF_API_PATH,
  POPUPS_ON_API_PATH,
  POPUP_SETTINGS_API_PATH,
  REST_DAYS_MAX,
  restDaysOf,
  type PopupSettings,
} from './popup-settings.ts';
import { POPUPS_PATH, type PopupGates } from './popup-types.ts';

const SWITCH_ID = 'popups-enabled';
const REST_ID = 'popups-rest-days';
const CART_ID = 'popups-hold-with-cart';

interface Draft {
  readonly enabled: boolean;
  /** As typed. */
  readonly restDays: string;
  readonly holdWithCart: boolean;
}
const toDraft = ({ enabled, restDays, holdWithCart }: PopupSettings): Draft => ({
  enabled,
  restDays: String(restDays),
  holdWithCart,
});
const versionOf = (settings: PopupSettings) => settings.version;
async function reload(): Promise<PopupSettings | null> {
  const fresh = await callApi<PopupSettings>('GET', POPUP_SETTINGS_API_PATH);
  return fresh.ok ? fresh.body : null;
}

/**
 * Popups › Settings (popup upgrade, design section 6.4): the switch that shows popups on the buyer
 * site, the rest after a buyer closes any popup, and whether popups wait while the cart has items.
 * Turning popups off needs the pause key; everything else the approve key. One Save sends what
 * changed, in the order that never shows buyers more than the admin asked for: off before the
 * rules, on after them. A save that moves the switch asks first.
 */
export function PopupSettingsPanel({
  initial,
  gates,
  csrfToken,
}: {
  readonly initial: PopupSettings;
  readonly gates: PopupGates;
  readonly csrfToken: string;
}) {
  const t = useTranslations('content.popups.settings');
  const tErrors = useTranslations('settings.errors');
  const locale = useLocale();
  const router = useRouter();
  const chrome = useSettingsChrome();
  const command = useDocumentCommand<PopupSettings>(csrfToken);
  const [invalid, setInvalid] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [unread, setUnread] = useState(false);
  const [asking, setAsking] = useState(false);
  /** What a save that failed halfway did change. */
  const [partial, setPartial] = useState<'off' | 'rules' | null>(null);

  const state = (on: boolean) => t(on ? 'on' : 'off');
  const form = useSettingsForm<PopupSettings, Draft>({
    initial,
    toDraft,
    versionOf,
    reload,
    changes: (saved, draft): readonly FieldChange[] => [
      ...(saved.enabled === draft.enabled
        ? []
        : [
            {
              key: 'enabled',
              label: t('enabled.label'),
              saved: state(saved.enabled),
              yours: state(draft.enabled),
            },
          ]),
      ...(restDaysOf(draft.restDays) === saved.restDays
        ? []
        : [
            {
              key: 'restDays',
              label: t('rest.label'),
              saved: t('rest.value', { days: saved.restDays }),
              yours: draft.restDays.trim(),
            },
          ]),
      ...(saved.holdWithCart === draft.holdWithCart
        ? []
        : [
            {
              key: 'holdWithCart',
              label: t('cart.label'),
              saved: state(saved.holdWithCart),
              yours: state(draft.holdWithCart),
            },
          ]),
    ],
  });
  const { saved, draft } = form;
  const changed = (key: string) => form.changes.some((change) => change.key === key);
  const canSwitch = saved.enabled ? gates.pause : gates.approve;
  const canEdit = canSwitch || gates.approve;

  const edit = (patch: Partial<Draft>) => form.setDraft((current) => ({ ...current, ...patch }));
  function discard() {
    form.discard();
    setInvalid(false);
    setUnread(false);
    setPartial(null);
    command.reset();
  }
  function submit() {
    if (!form.dirty || form.saving) return;
    if (restDaysOf(draft.restDays) === null) {
      setInvalid(true);
      setAttempts((n) => n + 1);
      return;
    }
    if (changed('enabled')) setAsking(true);
    else void save();
  }

  async function save() {
    setAsking(false);
    setUnread(false);
    setPartial(null);
    const restDays = restDaysOf(draft.restDays);
    if (restDays === null) return;
    const switched = changed('enabled');
    const rulesChanged = changed('restDays') || changed('holdWithCart');
    type Step = (version: number) => ReturnType<typeof command.run>;
    const rules: Step = (expectedVersion) =>
      command.run('PUT', POPUP_SETTINGS_API_PATH, {
        expectedVersion,
        restDays,
        holdWithCart: draft.holdWithCart,
      });
    const steps: Step[] = [
      ...(switched && !draft.enabled ? [() => command.run('POST', POPUPS_OFF_API_PATH, {})] : []),
      ...(rulesChanged ? [rules] : []),
      ...(switched && draft.enabled
        ? [
            (expectedVersion: number) =>
              command.run('POST', POPUPS_ON_API_PATH, { expectedVersion }),
          ]
        : []),
    ];

    const result = await form.run(async (expected): Promise<SaveResult<PopupSettings>> => {
      const refused = (problem: DocumentProblem | undefined): SaveResult<PopupSettings> =>
        problem?.code === 'storefront.conflict' ? { status: 'conflict' } : { status: 'failed' };
      let done: PopupSettings | null = null;
      for (const [index, step] of steps.entries()) {
        // Each step makes one version. Turning off takes no version, so another admin's change in
        // between shows here as a conflict instead of being overwritten.
        const answer = await step(expected + index);
        if (answer?.ok === true) {
          done = answer.view;
          continue;
        }
        if (done !== null) {
          // The first step holds: it is the new baseline, and the rest of the draft stays unsaved.
          form.adopt(done);
          form.setDraft(draft);
          setPartial(done.enabled ? null : draft.enabled ? 'rules' : 'off');
        }
        return refused(answer?.problem);
      }
      return done === null ? { status: 'failed' } : { status: 'saved', saved: done };
    });
    if (result.status === 'saved') {
      toast.success(t('saved'));
      // The list shows a warning while popups are off; it is read again on the way back.
      router.refresh();
    } else if (result.status === 'conflict') setUnread(result.reloaded === false);
  }

  const { problem } = command;
  const failure =
    problem === null
      ? null
      : problem.code === 'storefront.conflict'
        ? unread
          ? t('error.conflict')
          : null
        : t(
            `error.${problem.status === 403 ? 'denied' : problem.code === 'network' ? 'network' : 'other'}`,
          );
  const restError =
    invalid && restDaysOf(draft.restDays) === null
      ? t('rest.invalid', { max: REST_DAYS_MAX })
      : undefined;
  const banners = [
    canEdit ? null : (
      <Banner key="read-only" tone="info">
        {t('read-only')}
      </Banner>
    ),
    restError === undefined ? null : (
      <SettingsErrorSummary
        key="invalid"
        title={tErrors('title', { count: 1 })}
        items={[{ id: `setting-${REST_ID}`, label: t('rest.label'), reason: restError }]}
        focusSignal={attempts}
      />
    ),
    form.theirs === null ? null : (
      <SettingsConflictView key="conflict" conflictId={form.conflictId} changes={form.changes} />
    ),
    failure === null ? null : (
      <Banner key="failure" tone="critical">
        {partial === null ? failure : `${t(`partial.${partial}`)} ${failure}`}
      </Banner>
    ),
  ].filter((node) => node !== null);
  const { changedAt } = saved;
  const direction = draft.enabled ? 'on' : 'off';

  return (
    <SettingsPage
      title={t('title')}
      {...(changedAt === null
        ? {}
        : {
            lastChanged: {
              text: t('last-changed', { when: absoluteTime(changedAt, locale) }),
              dateTime: changedAt,
            },
          })}
      actions={
        <LinkButton variant="secondary" href={POPUPS_PATH}>
          {t('all')}
        </LinkButton>
      }
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      onSubmit={canEdit ? submit : undefined}
      dirty={form.dirty}
      dirtyCount={form.count}
      leave={chrome.leave}
      saveBar={
        canEdit ? (
          <SaveBar
            {...chrome.saveBar({
              count: form.count,
              errorCount: restError === undefined ? 0 : 1,
              saving: form.saving,
              onDiscard: discard,
            })}
          />
        ) : null
      }
      overlay={
        asking ? (
          <Dialog
            open
            title={t(`confirm.${direction}-title`)}
            onClose={() => setAsking(false)}
            actions={
              <>
                <Button variant="secondary" onClick={() => setAsking(false)}>
                  {t('confirm.cancel')}
                </Button>
                <Button onClick={() => void save()}>{t(`confirm.${direction}`)}</Button>
              </>
            }
          >
            <p className="m-0">
              {t(
                direction === 'off' && !gates.approve
                  ? 'confirm.off-body-no-approve'
                  : `confirm.${direction}-body`,
              )}
            </p>
          </Dialog>
        ) : null
      }
    >
      <SettingsSection title={t('section')}>
        <SettingRow
          settingId={SWITCH_ID}
          label={t('enabled.label')}
          help={
            canSwitch || !canEdit
              ? t('enabled.help')
              : t(saved.enabled ? 'enabled.needs-pause' : 'enabled.needs-approve')
          }
          changed={changed('enabled')}
          disabled={!canSwitch || form.saving}
        >
          <SettingSwitch
            name={SWITCH_ID}
            onText={t('on')}
            offText={t('off')}
            checked={draft.enabled}
            onCheckedChange={(enabled) => edit({ enabled })}
          />
        </SettingRow>
        <SettingRow
          id={`setting-${REST_ID}`}
          settingId={REST_ID}
          label={t('rest.label')}
          help={gates.approve || !canEdit ? t('rest.help') : t('needs-approve')}
          error={restError}
          changed={changed('restDays')}
          disabled={!gates.approve || form.saving}
        >
          <SettingInput
            name={REST_ID}
            dir="ltr"
            autoComplete="off"
            inputMode="numeric"
            maxLength={2}
            className="md:max-w-32"
            value={draft.restDays}
            onChange={(event) => edit({ restDays: event.target.value })}
          />
        </SettingRow>
        <SettingRow
          settingId={CART_ID}
          label={t('cart.label')}
          help={gates.approve || !canEdit ? t('cart.help') : t('needs-approve')}
          changed={changed('holdWithCart')}
          disabled={!gates.approve || form.saving}
        >
          <SettingSwitch
            name={CART_ID}
            onText={t('on')}
            offText={t('off')}
            checked={draft.holdWithCart}
            onCheckedChange={(holdWithCart) => edit({ holdWithCart })}
          />
        </SettingRow>
      </SettingsSection>
    </SettingsPage>
  );
}
