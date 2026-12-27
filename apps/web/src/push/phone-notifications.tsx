'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SettingToggle } from '../account/setting-toggle.tsx';
import { formatClock } from '../format/clock.ts';
import { zoneLabel } from '../checkout/schedule.ts';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import { readPushView, type PushView } from './push-api.ts';
import { browserFacts, pushSupport, type PushSupport } from './support.ts';
import {
  confirmHere,
  turnOffEverywhere,
  turnOffHere,
  turnOnHere,
  type TurnOnProblem,
} from './this-device.ts';

export interface PhoneNotifications {
  readonly view: PushView;
  readonly support: PushSupport;
  /** The buyer blocked this site's notifications in the browser. */
  readonly blocked: boolean;
  /** This browser's device while it is on. */
  readonly here: string | null;
  readonly busy: boolean;
  /** What the last press did, or why it did nothing. */
  readonly outcome: TurnOnProblem | 'on' | 'off' | 'all-off' | 'off-failed' | null;
  readonly turnOn: () => void;
  readonly turnOff: () => void;
  readonly turnEveryOff: () => void;
}

type Known = Pick<PhoneNotifications, 'view' | 'support' | 'blocked' | 'here'>;

const isBlocked = (support: PushSupport): boolean =>
  support === 'supported' && window.Notification.permission === 'denied';

/**
 * The notifications of this browser and of the buyer's other devices; null until the API and the
 * browser answered, and for as long as there is nothing to offer: the Market has them off and no
 * device is on.
 */
export function usePhoneNotifications(live: boolean): PhoneNotifications | null {
  const { setCustomer, finishCodeSignIn } = useStore();
  const [known, setKnown] = useState<Known | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<PhoneNotifications['outcome']>(null);

  const read = useCallback(async (): Promise<Known | null> => {
    const support = pushSupport(browserFacts());
    // First, so that the list below no longer holds what another customer left here.
    const confirmed = support === 'supported' ? await confirmHere() : null;
    const here = confirmed?.kind === 'on' ? confirmed.id : null;
    const answer = await readPushView();
    if (answer.kind === 'signed-out') setCustomer(null);
    if (answer.kind !== 'ok') return null;
    return { view: answer.value, support, blocked: isBlocked(support), here };
  }, [setCustomer]);

  useEffect(() => {
    if (!live) return;
    let current = true;
    void read().then((found) => {
      if (current) setKnown(found);
    });
    // Back from the browser's settings, where the buyer may have unblocked the site.
    const again = () => {
      if (document.visibilityState !== 'visible') return;
      setKnown((was) => was && { ...was, blocked: isBlocked(was.support) });
    };
    document.addEventListener('visibilitychange', again);
    return () => {
      current = false;
      document.removeEventListener('visibilitychange', again);
    };
  }, [live, read]);

  if (known === null) return null;
  const nothing = known.view.publicKey === null && known.view.devices.length === 0;
  // After the last device was turned off the card stays to say so.
  if (nothing && !busy && outcome === null) return null;

  /** One change at a time: the switch keeps the focus, a second press waits for the answer. */
  const change = (work: () => Promise<PhoneNotifications['outcome']>) => () => {
    if (busy) return;
    setBusy(true);
    setOutcome(null);
    void work()
      .then(async (done) => {
        const found = await read();
        if (found !== null) setKnown(found);
        setOutcome(done);
      })
      .finally(() => setBusy(false));
  };
  /** Shown at once, also when the read after the change fails. */
  const now = (here: string | null, devices: readonly string[]) =>
    setKnown({ ...known, here, view: { ...known.view, devices } });
  const { publicKey, devices } = known.view;
  return {
    ...known,
    busy,
    outcome,
    turnOn: change(async () => {
      if (publicKey === null) return 'unavailable';
      const answer = await turnOnHere(publicKey);
      if (answer.kind === 'on') {
        now(answer.id, [answer.id, ...devices.filter((id) => id !== answer.id)]);
        return 'on';
      }
      if (answer.kind === 'problem') return answer.problem;
      // Whoever is signed in here now sees their own page, and can press for themselves.
      if (answer.kind === 'signed-out' || (await finishCodeSignIn()) !== 'ok') setCustomer(null);
      return null;
    }),
    turnOff: change(async () => {
      if (known.here === null || !(await turnOffHere(known.here))) return 'off-failed';
      now(
        null,
        devices.filter((id) => id !== known.here),
      );
      return 'off';
    }),
    turnEveryOff: change(async () => {
      if (!(await turnOffEverywhere())) return 'off-failed';
      now(null, []);
      return 'all-off';
    }),
  };
}

/** Why the switch cannot be turned on, or null when it can. */
function reasonOf(phone: PhoneNotifications) {
  if (phone.support !== 'supported') return phone.support;
  if (phone.view.publicKey === null) return 'not-available';
  return phone.blocked ? 'blocked' : null;
}

/**
 * "Notifications on this device": one switch for offers and news, saved at once. The words beside
 * it are the consent (`PUSH_WORDING`), so they show with every state in which it can be turned on.
 */
export function PhoneNotificationsCard({ phone }: { readonly phone: PhoneNotifications }) {
  const t = useTranslations('account.settings.phone');
  const locale = useLocale();
  const { here, outcome, view } = phone;
  const { marketing } = view;
  const clock = (time: string) => formatClock(time, locale, time);
  const reason = reasonOf(phone);
  const others = view.devices.filter((id) => id !== here).length;
  const done = outcome === 'on' || outcome === 'off' || outcome === 'all-off' ? outcome : null;
  const problem = done === null ? outcome : null;
  // The button is gone, or the switch is locked now: the focus moves to what is said about it.
  const said = useRef<HTMLParagraphElement>(null);
  const moved = outcome === 'all-off' || outcome === 'denied';
  useEffect(() => {
    if (moved) said.current?.focus();
  }, [moved]);
  return (
    <section className="ac-card" aria-labelledby="settings-phone">
      <h2 id="settings-phone">{t('title')}</h2>
      <div>
        <SettingToggle
          title={t('offers')}
          body={
            marketing === null
              ? t('body-plain')
              : t('body', {
                  count: marketing.perWindow,
                  days: marketing.windowDays,
                  from: clock(marketing.quiet.from),
                  until: clock(marketing.quiet.until),
                  zone: zoneLabel(marketing.timeZone, locale),
                })
          }
          on={here !== null}
          // One that is on can always be turned off.
          locked={reason !== null && here === null}
          busy={phone.busy}
          onChange={() => (here === null ? phone.turnOn() : phone.turnOff())}
        />
      </div>
      {reason === 'home-screen' ? (
        <div className="ac-note">
          <Icon name="info" />
          <div>
            {t('iphone.help')} {t('iphone.version')}
            <ol className="ac-steps">
              <li>{t('iphone.share')}</li>
              <li>{t('iphone.add')}</li>
              <li>{t('iphone.open')}</li>
            </ol>
          </div>
        </div>
      ) : reason !== null && problem !== 'denied' ? (
        <p className="ac-note">
          <Icon name="info" />
          <span>{t(`reason.${reason}`)}</span>
        </p>
      ) : null}
      {others > 0 ? (
        <div className="ac-acts ac-mid">
          <span className="ac-sub">{t('others', { count: others })}</span>
          <button
            type="button"
            className="btn ghost"
            aria-disabled={phone.busy}
            onClick={phone.turnEveryOff}
          >
            {t('all-off')}
          </button>
        </div>
      ) : null}
      <div className="ac-live" role="status">
        {done === null ? null : (
          <p className="ac-note" ref={said} tabIndex={-1}>
            <Icon name="check" />
            <span>{t(`done.${done}`)}</span>
          </p>
        )}
      </div>
      {problem === null ? null : (
        <p className="ac-note ac-warn" role="alert" ref={said} tabIndex={-1}>
          <Icon name="info" />
          <span>
            {problem === 'denied'
              ? t('reason.blocked')
              : t(`problem.${problem}`, { limit: view.limit })}
          </span>
        </p>
      )}
    </section>
  );
}
