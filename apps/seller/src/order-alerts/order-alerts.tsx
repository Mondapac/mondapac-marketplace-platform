'use client';

import {
  Banner,
  Button,
  Icon,
  LinkButton,
  rememberSoundDefaults,
  RING_TONES,
  RING_VOLUMES,
  SaveBar,
  SettingRow,
  SettingSelect,
  SettingsPage,
  SettingsSection,
  SettingsViewOnlyBanner,
  SettingSwitch,
  toast,
  useDeviceSound,
  useSettingsForm,
  VOLUME_GAIN,
  type ChangeValueData,
  type FieldChange,
  type LastChangedValue,
  type SaveResult,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { COUNTER_HREF } from '../counter/types.ts';
import { NOTICES_STORAGE } from '../notifications/orders-answered.ts';
import { panelChime } from '../notifications/panel-chime.ts';
import { ORDER_SOUND, RINGS } from '../notifications/types.ts';
import {
  PhoneDevices,
  ThisDeviceNotifications,
  usePhoneNotifications,
} from '../push/phone-notifications.tsx';
import type { PushView } from '../push/types.ts';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useChangeHistory } from '../settings/last-changed.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import {
  ORDER_ALERTS_HISTORY_PATH,
  ORDER_ALERTS_PATH,
  orderAlertsOf,
  soundDefaultsOf,
  type OrderAlertsView,
  type ShopOrderAlerts,
} from './types.ts';

/** The choice that follows what stands behind it; the API and the browser store none for it. */
const FOLLOW = '';

const reload = async (): Promise<OrderAlertsView | null> => {
  const fresh = await callApi<unknown>('GET', ORDER_ALERTS_PATH);
  return fresh.ok ? orderAlertsOf(fresh.body) : null;
};

/** Who changed the shop's settings last, for the line under the page's title. */
async function readLastChanged(): Promise<LastChangedValue | null> {
  const page = await callApi<{ readonly items?: readonly LastChangedValue[] }>(
    'GET',
    `${ORDER_ALERTS_HISTORY_PATH}?limit=1`,
  );
  return page.ok ? (page.body.items?.[0] ?? null) : null;
}

function problemOf(failure: { readonly code: string; readonly status: number }): string {
  if (failure.code === 'access.denied' || failure.code === 'access.acting-as-refused') {
    return 'denied';
  }
  if (failure.code === 'request.csrf') return 'csrf';
  if (failure.status === 429) return 'throttled';
  return failure.code === 'validation.failed' ? 'invalid' : 'unavailable';
}

/**
 * Settings › Store › Order alerts (panel sound design, section 5): how the whole shop rings for a new
 * order, saved with the save bar, and the sound of this one device, saved at once in the browser. A
 * choice that is not made follows what stands behind it: the device the shop, the shop Mondapac.
 * Phone notifications (Web Push) are there only while Mondapac has them on: the shop's switch, then
 * each member turns them on for their own devices.
 */
export function OrderAlerts({
  initial,
  lastChanged,
  csrfToken,
  canEdit,
  hearsOrders,
  push,
}: {
  readonly initial: OrderAlertsView;
  readonly lastChanged: LastChangedValue | null;
  readonly csrfToken: string;
  /** Whether the member may change what the whole shop hears. */
  readonly canEdit: boolean;
  /** Whether the member sees orders, so that this device rings. */
  readonly hearsOrders: boolean;
  /** The member's devices with phone notifications; null when not read. */
  readonly push: PushView | null;
}) {
  const t = useTranslations();
  const p = useTranslations('order-alerts');
  const chrome = useSettingsChrome();
  const [problem, setProblem] = useState<string | null>(null);
  const [changed, setChanged] = useState(lastChanged);

  const nameOf = (field: 'tone' | 'volume', value: string) => p(`${field}.${value}`);
  const onOff = (value: boolean) => p(value ? 'on' : 'off');
  const shownIn = (view: OrderAlertsView, field: keyof ShopOrderAlerts, draft: ShopOrderAlerts) => {
    if (field === 'repeat') return onOff(draft.repeat ?? view.platform.repeat);
    if (field === 'phoneNotifications') return onOff(draft.phoneNotifications);
    const own = draft[field];
    return own === null
      ? p('follow-platform', { value: nameOf(field, view.platform[field]) })
      : nameOf(field, own);
  };
  const fields = ['tone', 'volume', 'repeat', 'phoneNotifications'] as const;

  const form = useSettingsForm<OrderAlertsView, ShopOrderAlerts>({
    initial,
    toDraft: (view) => view.shop,
    versionOf: (view) => view.version,
    reload,
    changes: (view, draft): readonly FieldChange[] =>
      fields
        .filter((field) => draft[field] !== view.shop[field])
        .map((field) => ({
          key: field,
          label: p(`shop.${field}.label`),
          saved: shownIn(view, field, view.shop),
          yours: shownIn(view, field, draft),
        })),
  });
  const { platform } = form.saved;
  const count = canEdit ? form.count : 0;
  // The platform keeps the repeats on only where its own value is on; otherwise a shop may choose.
  const keptOn = platform.repeat && !platform.sellerMayTurnOff;
  const differs = (field: keyof ShopOrderAlerts) => form.draft[field] !== form.saved.shop[field];

  // The ring of this panel follows a save at once, and what this page has just read.
  const { inForce } = form.saved;
  useEffect(() => rememberSoundDefaults(NOTICES_STORAGE, soundDefaultsOf(inForce)), [inForce]);

  const phone = usePhoneNotifications(push, inForce.phoneNotifications, csrfToken);
  const phones = hearsOrders && platform.phoneNotifications ? phone : null;

  const history = useChangeHistory(changed, ORDER_ALERTS_HISTORY_PATH, {
    fieldLabel: (field) =>
      (fields as readonly string[]).includes(field) ? p(`shop.${field}.label`) : field,
    value: (field, value: ChangeValueData) => {
      if (value === null) return p('as-platform');
      return (field === 'tone' || field === 'volume') && typeof value === 'string'
        ? nameOf(field, value)
        : undefined;
    },
  });

  async function save() {
    setProblem(null);
    const result = await form.run(async (expectedVersion): Promise<SaveResult<OrderAlertsView>> => {
      const { tone, volume, repeat, phoneNotifications } = form.draft;
      const answer = await callApi<unknown>(
        'PUT',
        ORDER_ALERTS_PATH,
        { expectedVersion, tone, volume, repeat, phoneNotifications },
        csrfToken,
      );
      if (answer.ok) {
        const saved = orderAlertsOf(answer.body);
        if (saved !== null) return { status: 'saved', saved };
        setProblem('unavailable');
        return { status: 'failed' };
      }
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      else if (answer.failure.code === 'conflict.stale') return { status: 'conflict' };
      else setProblem(problemOf(answer.failure));
      return { status: 'failed' };
    });
    if (result.status === 'saved') {
      toast.success(p('saved'));
      setChanged(await readLastChanged());
    } else if (result.status === 'conflict') {
      if (result.reloaded === false) setProblem('stale');
      else setChanged(await readLastChanged());
    }
  }

  const banners = [
    canEdit ? null : (
      <SettingsViewOnlyBanner key="view-only" title={t('settings.view-only.title')}>
        {p('view-only')}
      </SettingsViewOnlyBanner>
    ),
    form.theirs === null ? null : (
      <SettingsConflictView
        key="conflict"
        conflictId={form.conflictId}
        changes={form.changes}
        winner={changed}
      />
    ),
    problem === null ? null : (
      <Banner key="problem" tone="critical">
        {p(`error.${problem}`)}
      </Banner>
    ),
  ].filter((node) => node !== null);

  const choice = (field: 'tone' | 'volume', values: readonly string[]) => (
    <SettingRow
      settingId={`order-alerts-${field}`}
      label={p(`shop.${field}.label`)}
      help={p(`shop.${field}.help`)}
      changed={differs(field)}
      disabled={!canEdit}
    >
      <SettingSelect
        name={field}
        className="md:max-w-72"
        value={form.draft[field] ?? FOLLOW}
        onChange={(event) => {
          const next = event.target.value === FOLLOW ? null : event.target.value;
          form.setDraft((current) => ({ ...current, [field]: next }));
        }}
        options={[
          { value: FOLLOW, label: p('follow-platform', { value: nameOf(field, platform[field]) }) },
          ...values.map((value) => ({ value, label: nameOf(field, value) })),
        ]}
      />
    </SettingRow>
  );

  return (
    <SettingsPage
      title={p('title')}
      lastChanged={canEdit ? history.line : undefined}
      overlay={canEdit ? history.drawer : undefined}
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      onSubmit={canEdit ? () => void save() : undefined}
      dirty={canEdit && form.dirty}
      dirtyCount={count}
      leave={chrome.leave}
      saveBar={
        canEdit ? (
          <SaveBar
            {...chrome.saveBar({
              count,
              saving: form.saving,
              onDiscard: () => {
                form.discard();
                setProblem(null);
              },
            })}
          />
        ) : null
      }
    >
      <SettingsSection title={p('shop.title')} description={p('shop.help')}>
        {choice('tone', RING_TONES)}
        {choice('volume', RING_VOLUMES)}
        <SettingRow
          settingId="order-alerts-repeat"
          label={p('shop.repeat.label')}
          help={p(keptOn ? 'shop.repeat.locked' : 'shop.repeat.help')}
          changed={differs('repeat')}
          disabled={!canEdit || keptOn}
        >
          <SettingSwitch
            checked={keptOn || (form.draft.repeat ?? platform.repeat)}
            onCheckedChange={(on) =>
              form.setDraft((current) => ({
                ...current,
                // The platform's own value is no choice of the shop: it goes on following.
                repeat: on === platform.repeat && form.saved.shop.repeat !== on ? null : on,
              }))
            }
            onText={p(keptOn ? 'on-locked' : 'on')}
            offText={p('off')}
          />
        </SettingRow>
        {platform.phoneNotifications ? (
          <SettingRow
            label={p('shop.phoneNotifications.label')}
            help={p('shop.phoneNotifications.help')}
            changed={differs('phoneNotifications')}
            disabled={!canEdit}
          >
            <SettingSwitch
              checked={form.draft.phoneNotifications}
              onCheckedChange={(on) =>
                form.setDraft((current) => ({ ...current, phoneNotifications: on }))
              }
              onText={p('on')}
              offText={p('off')}
            />
          </SettingRow>
        ) : null}
      </SettingsSection>
      {hearsOrders ? (
        <ThisDevice mayTurnOff={inForce.sellerMayTurnOff}>
          {phones === null ? null : (
            <ThisDeviceNotifications phone={phones} shopOn={inForce.phoneNotifications} />
          )}
        </ThisDevice>
      ) : null}
      {phones === null ? null : <PhoneDevices phone={phones} />}
      {hearsOrders && platform.counterScreen ? (
        <SettingsSection title={p('counter.title')} description={p('counter.help')}>
          <SettingRow plain label={p('counter.label')}>
            <LinkButton variant="secondary" href={COUNTER_HREF}>
              {p('counter.action')}
            </LinkButton>
          </SettingRow>
        </SettingsSection>
      ) : null}
    </SettingsPage>
  );
}

/** The sound of the device in front of the member; each change is saved at once in the browser. */
function ThisDevice({
  mayTurnOff,
  children,
}: {
  readonly mayTurnOff: boolean;
  /** The row of phone notifications. */
  readonly children: ReactNode;
}) {
  const p = useTranslations('order-alerts');
  const device = useDeviceSound(NOTICES_STORAGE, RINGS);
  const [blocked, setBlocked] = useState(false);
  const choice = (field: 'tone' | 'volume', values: readonly string[]) => (
    <SettingRow label={p(`device.${field}`)}>
      <SettingSelect
        className="md:max-w-72"
        value={device.own[field] ?? FOLLOW}
        onChange={(event) =>
          device.choose(field, event.target.value === FOLLOW ? null : event.target.value)
        }
        options={[
          {
            value: FOLLOW,
            label: p('device.follow-shop', { value: p(`${field}.${device.defaults[field]}`) }),
          },
          ...values.map((value) => ({ value, label: p(`${field}.${value}`) })),
        ]}
      />
    </SettingRow>
  );
  return (
    <SettingsSection title={p('device.title')} description={p('device.help')}>
      <SettingRow
        settingId="order-alerts-device"
        label={p('device.sound.label')}
        help={p(mayTurnOff ? 'device.sound.help' : 'device.sound.locked')}
        disabled={!mayTurnOff}
      >
        <SettingSwitch
          checked={device.on.has(ORDER_SOUND)}
          onCheckedChange={(on) => device.choose(ORDER_SOUND, on ? 'on' : 'off')}
          onText={p(mayTurnOff ? 'on' : 'on-locked')}
          offText={p('off')}
        />
      </SettingRow>
      {choice('tone', RING_TONES)}
      {choice('volume', RING_VOLUMES)}
      <SettingRow plain label={p('device.test.label')} help={p('device.test.help')}>
        <Button
          variant="secondary"
          onClick={() =>
            void panelChime()
              .play(device.tone, VOLUME_GAIN[device.volume])
              .then((played) => setBlocked(!played))
          }
        >
          <Icon name="volume" />
          {p('device.test.action')}
        </Button>
        {blocked ? (
          <p role="alert" className="mt-1.5 text-sm text-critical-fg">
            {p('device.test.blocked')}
          </p>
        ) : null}
      </SettingRow>
      {children}
    </SettingsSection>
  );
}
