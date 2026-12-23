'use client';

import { rememberSoundDefaults, type FeedNotice, type NoticeFeed } from '@mondapac/ui';
import { useEffect } from 'react';
import { callApi } from '../api/client.ts';
import { ORDER_ALERTS_PATH, orderAlertsOf, soundDefaultsOf } from '../order-alerts/types.ts';
import { NOTICES_STORAGE } from './orders-answered.ts';

/** How long the shop's settings may be out of date on an open panel. */
const READ_EVERY_MILLISECONDS = 5 * 60_000;

/** When this tab last asked: for the panel, as each page mounts the bell anew. */
let askedAt = Number.NEGATIVE_INFINITY;

/**
 * Keeps this device's copy of the shop's Order alerts settings: read with the first poll of the bell
 * and then every few minutes. While they cannot be read, the last copy holds.
 */
export function useShopSound(onPoll: NoticeFeed<FeedNotice>['onPoll'], enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return undefined;
    return onPoll(async () => {
      const since = Date.now() - askedAt;
      // A clock set back asks again.
      if (since >= 0 && since < READ_EVERY_MILLISECONDS) return;
      askedAt = Date.now();
      const answer = await callApi<unknown>('GET', ORDER_ALERTS_PATH);
      const alerts = answer.ok ? orderAlertsOf(answer.body) : null;
      if (alerts !== null) rememberSoundDefaults(NOTICES_STORAGE, soundDefaultsOf(alerts.inForce));
    });
  }, [enabled, onPoll]);
}
