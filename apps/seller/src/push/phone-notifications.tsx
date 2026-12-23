'use client';

import { Badge, Button, SettingRow, SettingsSection, SettingSwitch, toast } from '@mondapac/ui';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatInstant } from '../catalog/format.ts';
import { deviceLabel } from '../profile/device-label.ts';
import { browserFacts, pushSupport, type PushSupport } from './support.ts';
import {
  deviceHere,
  forgetHere,
  readPushView,
  subscriptionHere,
  turnOffDevice,
  turnOnHere,
  type TurnOnProblem,
} from './this-device.ts';
import type { PushDevice, PushView } from './types.ts';

export interface PhoneNotifications {
  /** Null until the browser was asked. */
  readonly support: PushSupport | null;
  /** The member blocked this site's notifications in the browser. */
  readonly blocked: boolean;
  /** Null when the API did not answer. */
  readonly view: PushView | null;
  /** The device of the list that is this browser. */
  readonly here: PushDevice | undefined;
  /** What is being changed now: `here`, or a device's id. */
  readonly busy: string | null;
  readonly problem: TurnOnProblem | 'off-failed' | null;
  readonly turnOn: () => Promise<void>;
  readonly turnOff: (device: PushDevice) => Promise<void>;
}

const HERE = 'here';

/** Phone notifications of this browser and of the member's other devices. */
export function usePhoneNotifications(
  initial: PushView | null,
  /** Whether Mondapac and the shop have them on, as last saved. */
  on: boolean,
  csrfToken: string,
): PhoneNotifications {
  const t = useTranslations('push');
  const [view, setView] = useState(initial);
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [here, setHere] = useState<PushDevice | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<PhoneNotifications['problem']>(null);

  const look = useCallback(async (devices: readonly PushDevice[]) => {
    const found = pushSupport(browserFacts());
    const subscription = found === 'supported' ? await subscriptionHere().catch(() => null) : null;
    setBlocked(found === 'supported' && window.Notification.permission === 'denied');
    setHere(subscription === null ? undefined : deviceHere(devices));
    setSupport(found);
  }, []);

  const devices = view?.devices;
  useEffect(() => {
    const again = () => {
      // Back from the browser's settings, where the member may have unblocked the site.
      if (document.visibilityState === 'visible') void look(devices ?? []);
    };
    again();
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [devices, look]);

  // The key comes with the shop's switch: read again once a save changed it.
  const known = useRef(on);
  useEffect(() => {
    if (known.current === on) return;
    known.current = on;
    setProblem(null);
    void readPushView().then(setView);
  }, [on]);

  async function turnOn() {
    if (view === null || view.publicKey === null) return;
    setBusy(HERE);
    setProblem(null);
    const answer = await turnOnHere(view.publicKey, csrfToken);
    if (answer.kind === 'on') {
      setHere(answer.device);
      toast.success(t('turned-on'));
      setView((await readPushView()) ?? view);
    } else if (answer.problem === 'signed-out') {
      window.location.assign('/session-ended');
    } else {
      setProblem(answer.problem);
      if (answer.problem === 'denied') setBlocked(true);
      // At the limit the list shows which device to turn off.
      if (answer.problem === 'limit') setView((await readPushView()) ?? view);
    }
    setBusy(null);
  }

  async function turnOff(device: PushDevice) {
    const own = device.id === here?.id;
    setBusy(own ? HERE : device.id);
    setProblem(null);
    if (await turnOffDevice(device.id, csrfToken)) {
      if (own) {
        setHere(undefined);
        await forgetHere();
      }
      setView((current) =>
        current === null
          ? null
          : { ...current, devices: current.devices.filter(({ id }) => id !== device.id) },
      );
      toast.success(t('turned-off'));
    } else {
      setProblem('off-failed');
    }
    setBusy(null);
  }

  return { support, blocked, view, here, busy, problem, turnOn, turnOff };
}

/** Why the switch cannot be turned on, or null when it can. */
function reasonOf(phone: PhoneNotifications, shopOn: boolean): string | null {
  if (!shopOn) return 'shop-off';
  if (phone.support === 'unsupported' || phone.support === 'ios-too-old') return phone.support;
  if (phone.view === null || phone.view.publicKey === null) return 'not-available';
  return phone.blocked ? 'blocked' : null;
}

/** "Notifications on this device", saved at once; on an iPhone in Safari, how to get there. */
export function ThisDeviceNotifications({
  phone,
  shopOn,
}: {
  readonly phone: PhoneNotifications;
  readonly shopOn: boolean;
}) {
  const t = useTranslations('push');
  const reason = reasonOf(phone, shopOn);
  const on = phone.here !== undefined;
  if (phone.support === 'home-screen' && (reason === null || reason === 'blocked')) {
    return (
      <SettingRow plain label={t('here.label')} help={t('iphone.help')}>
        <ol className="list-decimal space-y-1.5 ps-5 text-sm text-fg">
          <li>{t('iphone.share')}</li>
          <li>{t('iphone.add')}</li>
          <li>{t('iphone.open')}</li>
        </ol>
        <p className="mt-2 text-sm text-fg-muted">{t('iphone.version')}</p>
      </SettingRow>
    );
  }
  return (
    <SettingRow
      label={t('here.label')}
      help={t('here.help')}
      // One that is on can always be turned off.
      disabled={phone.support === null || phone.busy !== null || (reason !== null && !on)}
    >
      <SettingSwitch
        checked={on}
        onCheckedChange={() =>
          void (phone.here === undefined ? phone.turnOn() : phone.turnOff(phone.here))
        }
        onText={t(shopOn ? 'on' : 'on-paused')}
        offText={t(phone.busy === HERE && !on ? 'turning-on' : 'off')}
      />
      {phone.support !== null && reason !== null ? (
        <p className="mt-1.5 text-sm text-fg-muted">{t(`reason.${reason}`)}</p>
      ) : null}
      {phone.problem !== null && !(reason === 'blocked' && phone.problem === 'denied') ? (
        <p role="alert" className="mt-1.5 text-sm text-critical-fg">
          {t(`problem.${phone.problem}`, { limit: phone.view?.limit ?? 0 })}
        </p>
      ) : null}
    </SettingRow>
  );
}

/** The member's own devices that get notifications (at most ten), each with Turn off. */
export function PhoneDevices({ phone }: { readonly phone: PhoneNotifications }) {
  const t = useTranslations();
  const p = useTranslations('push');
  const locale = useLocale();
  const zone = useTimeZone() ?? 'UTC';
  const devices = phone.view?.devices ?? [];
  if (devices.length === 0) return null;
  const when = (iso: string) => <time dateTime={iso}>{formatInstant(iso, locale, zone)}</time>;
  return (
    <SettingsSection title={p('devices.title')} description={p('devices.help')}>
      <ul className="divide-y divide-line-row">
        {devices.map((device) => {
          const name = deviceLabel(t, device.device);
          const own = device.id === phone.here?.id;
          return (
            <li key={device.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium break-words">{name}</span>
                  {own ? <Badge tone="success">{p('devices.here')}</Badge> : null}
                </div>
                <p className="text-sm text-fg-muted">
                  {p.rich('devices.opened', { time: () => when(device.renewedAt) })}
                </p>
                <p className="text-sm text-fg-muted">
                  {device.lastSentAt === null
                    ? p('devices.never-sent')
                    : p.rich('devices.sent', { time: () => when(device.lastSentAt ?? '') })}
                </p>
              </div>
              <Button
                variant="secondary"
                aria-label={p('devices.turn-off-name', { device: name })}
                loading={phone.busy === (own ? HERE : device.id)}
                disabled={phone.busy !== null}
                onClick={() => void phone.turnOff(device)}
              >
                {p('devices.turn-off')}
              </Button>
            </li>
          );
        })}
      </ul>
    </SettingsSection>
  );
}
