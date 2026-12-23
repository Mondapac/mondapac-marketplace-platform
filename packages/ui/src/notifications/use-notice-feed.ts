'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Chime } from './chime.ts';
import {
  isNewNotice,
  laterNotice,
  noticeToRing,
  pendingRingOf,
  VOLUME_GAIN,
  type NoticeFilter,
  type PendingRing,
  type RingGroup,
  type RingVolume,
} from './notices.ts';
import { defaultSound, deviceSound, exclusive, readStored, writeStored } from './device-sound.ts';
import type { ChimeSound, RingTone } from './sounds.ts';

/** The fields of a notice the bell reads; each panel's notices carry their own params. */
export interface FeedNotice {
  readonly id: string;
  readonly kind: string;
  readonly createdAt: string;
  readonly read: boolean;
}

/**
 * The panel's call to its own relay, as its `callApi` makes it. Only the status of a failure is
 * read: 401 and 403 stop the polling.
 */
export type NoticeCall = <T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  csrfToken?: string,
) => Promise<
  | { readonly ok: true; readonly body: T }
  | { readonly ok: false; readonly failure: { readonly status: number } }
>;

export interface NoticeFeedOptions {
  readonly call: NoticeCall;
  /** The notice routes, e.g. `notifications/seller/notices`. */
  readonly base: string;
  readonly csrfToken: string;
  /**
   * How often the unread count is asked for: while the tab is visible, and while it is hidden too
   * when a sound is on.
   */
  readonly pollMilliseconds: number;
  /**
   * Reads a notice route from a hidden tab, for a panel whose server must not take such a poll for
   * the person's activity (the admin panel's short idle timeout). Without it `call` is used.
   */
  readonly callInBackground?: (path: string) => ReturnType<NoticeCall>;
  /**
   * Names this panel's browser state, e.g. `mp.seller.notices`, shared by the panel's tabs in
   * local storage: `<name>.heard` (the newest notice already rung), `<name>.<group id>` (each
   * switch), `<name>.tone`, `<name>.volume`, `<name>.repeat` (an urgent notice that rings again)
   * and `<name>.ended` (the signed-out sound was played). Also the BroadcastChannel `<name>` and
   * the Web Lock `<name>.sound`.
   */
  readonly storageName: string;
  /** What rings, most urgent first. A constant of the module: a new array restarts the polling. */
  readonly rings: readonly RingGroup[];
  readonly chime: Chime;
  /**
   * Kinds that something else rings for now (the seller's order ring, which follows the orders
   * themselves): their notices only change the badge. Read at each poll.
   */
  readonly quietKinds?: () => ReadonlySet<string>;
  /** The live region's text when the count rises, e.g. "3 unread notifications". */
  readonly announce: (count: number) => string;
}

export interface NoticeFeedPage<N extends FeedNotice> {
  readonly state: 'loading' | 'error' | 'ready';
  readonly items: readonly N[];
  readonly next: string | null;
  readonly loadingMore: boolean;
  /** When the page arrived, for the relative times. */
  readonly now: number;
}

export interface NoticeFeed<N extends FeedNotice> {
  readonly unread: number;
  readonly open: boolean;
  readonly openDrawer: () => void;
  readonly close: () => void;
  readonly filter: NoticeFilter;
  readonly chooseFilter: (filter: NoticeFilter) => void;
  readonly page: NoticeFeedPage<N>;
  readonly loadMore: () => void;
  readonly retry: () => void;
  readonly markAll: () => void;
  readonly markingAll: boolean;
  /** Marks one notice read, shows it read in the list, and asks for the count again. */
  readonly markRead: (id: string) => Promise<void>;
  readonly sound: {
    /** Whether anything rings on this device. */
    readonly on: boolean;
    /** Each group's switch, in the order of `rings`. */
    readonly groups: readonly { readonly id: string; readonly on: boolean }[];
    readonly setGroup: (id: string, on: boolean) => void;
    readonly tone: RingTone;
    readonly setTone: (tone: RingTone) => void;
    readonly volume: RingVolume;
    readonly setVolume: (volume: RingVolume) => void;
    /** From a click: plays the ring at the device's volume, which also unblocks sound. */
    readonly test: () => void;
    /** From a click on the "turn on sound" control of the blocked warning. */
    readonly enable: () => void;
  };
  /**
   * Why a sound that is on cannot ring now, the gravest first: the session is gone, the server
   * has not answered for two minutes, or the browser blocks sound on this page.
   */
  readonly problem: 'signed-out' | 'offline' | 'blocked' | null;
  /** Asks for the count now (the "try again" of the offline warning). */
  readonly checkNow: () => void;
  /**
   * Runs `listener` with every poll of the count, under the same rules (hidden tab, sound off,
   * signed out), until the returned function is called. A constant function.
   */
  readonly onPoll: (listener: () => Promise<void>) => () => void;
  /**
   * Rings at a share (0 to 1) of the device's volume, in this tab or, where the browser blocks
   * sound here, in another one. A constant function.
   */
  readonly ring: (sound: ChimeSound, share: number) => Promise<void>;
  /** The polite live region's text. */
  readonly announcement: string;
}

/** No answer for this long is shown as a lost connection. */
export const OFFLINE_AFTER_MILLISECONDS = 120_000;
/** A repeat is due a little early, so a poll of the same rhythm never just misses it. */
const REPEAT_TOLERANCE_MILLISECONDS = 5_000;

/** The most a poll waits for its listeners before it looks at its own notices. */
const LISTENERS_WAIT_MILLISECONDS = 5_000;

const checkEvent = (storageName: string) => `${storageName}.check`;

/**
 * Tells the panel's bell, in every tab, that the person has just changed what it watches (an order
 * accepted or rejected): it asks again at once instead of at its next poll.
 */
export function checkNoticesNow(storageName: string): void {
  window.dispatchEvent(new Event(checkEvent(storageName)));
}

/** A ring this tab could not play, offered to the panel's other tabs. */
interface RingRequest {
  readonly token: string;
  readonly sound: ChimeSound;
  readonly gain: number;
}

const ringRequestOf = (data: unknown): RingRequest | null =>
  typeof data === 'object' && data !== null && 'token' in data ? (data as RingRequest) : null;

/** Reads a notice route, marked as a background read while the tab is hidden. */
function readRoute<T>(options: NoticeFeedOptions, path: string) {
  const { call, callInBackground } = options;
  return callInBackground !== undefined && document.visibilityState === 'hidden'
    ? (callInBackground(path) as ReturnType<typeof call<T>>)
    : call<T>('GET', path);
}

/**
 * The state behind a panel's topbar bell (in-app notifications packages 2 and 3; panel sound
 * phase 1): the unread badge, the notices list with its Unread / Read / All filter, and the sound.
 *
 * It asks for the count while the tab is visible, and goes on in a hidden tab while a sound is on.
 * The sound rings once per burst of new notices, for the most urgent of them, in one tab, never on
 * notices already waiting when the panel opens, and never as the only signal: the badge changes
 * and a polite live region says so. A group with `repeat` rings again until its notice is seen
 * (read, or the drawer opened, in any tab). When a sound that is on cannot ring, `problem` says why.
 */
export function useNoticeFeed<N extends FeedNotice>(options: NoticeFeedOptions): NoticeFeed<N> {
  const { base, csrfToken, pollMilliseconds, storageName, rings, chime } = options;
  // The panel's call and text may be new functions on each render; the effects read the latest.
  const latest = useRef(options);
  latest.current = options;
  const heardKey = `${storageName}.heard`;
  const repeatKey = `${storageName}.repeat`;
  const lockName = `${storageName}.sound`;
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<NoticeFilter>('unread');
  const [page, setPage] = useState<NoticeFeedPage<N>>({
    state: 'loading',
    items: [],
    next: null,
    loadingMore: false,
    now: 0,
  });
  const [markingAll, setMarkingAll] = useState(false);
  const [device, setDevice] = useState(() => defaultSound(rings));
  const soundOn = device.on.size > 0;
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [connection, setConnection] = useState<'ok' | 'offline' | 'signed-out'>('ok');
  const [announcement, setAnnouncement] = useState('');
  const lastUnread = useRef<number | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const pollRef = useRef<() => Promise<void>>(async () => {});
  const listRequest = useRef(0);
  const listeners = useRef(new Set<() => Promise<void>>());

  const loadList = useCallback(
    async (show: NoticeFilter, before: string | null = null) => {
      const request = ++listRequest.current;
      if (before === null) {
        setPage((current) => ({ ...current, state: 'loading', items: [], next: null }));
      } else {
        setPage((current) => ({ ...current, loadingMore: true }));
      }
      const query = before === null ? `show=${show}` : `show=${show}&before=${before}`;
      const result = await latest.current.call<{
        readonly items: readonly N[];
        readonly next: string | null;
      }>('GET', `${base}?${query}`);
      if (request !== listRequest.current) return;
      if (!result.ok) {
        setPage((current) =>
          before === null
            ? { state: 'error', items: [], next: null, loadingMore: false, now: Date.now() }
            : { ...current, loadingMore: false },
        );
        return;
      }
      const body = result.body;
      setPage((current) => ({
        state: 'ready',
        items: before === null ? body.items : [...current.items, ...body.items],
        next: body.next,
        loadingMore: false,
        now: Date.now(),
      }));
    },
    [base],
  );

  /** The first page of unread notices, or null when it cannot be read. */
  const readUnread = useCallback(async (): Promise<readonly FeedNotice[] | null> => {
    const result = await readRoute<{ readonly items: readonly FeedNotice[] }>(
      latest.current,
      `${base}?show=unread`,
    );
    return result.ok ? result.body.items.filter((notice) => !notice.read) : null;
  }, [base]);

  /** Plays here, or asks another tab when the browser blocks sound in this one. */
  const ring = useCallback(
    async (sound: ChimeSound, share: number) => {
      const gain = VOLUME_GAIN[deviceSound(storageName, rings).volume] * share;
      if (await chime.play(sound, gain)) return;
      setSoundBlocked(true);
      const request: RingRequest = { token: `${Date.now()}-${Math.random()}`, sound, gain };
      channel.current?.postMessage(request);
    },
    [chime, rings, storageName],
  );

  const onPoll = useCallback((listener: () => Promise<void>) => {
    listeners.current.add(listener);
    return () => void listeners.current.delete(listener);
  }, []);

  const heard = useCallback(
    async (newest: Pick<FeedNotice, 'id' | 'kind'> | null) => {
      const on = deviceSound(storageName, rings);
      const quiet = latest.current.quietKinds?.();
      const groups = rings
        .filter((group) => on.on.has(group.id))
        .map((group) =>
          quiet === undefined
            ? group
            : { ...group, kinds: new Set([...group.kinds].filter((kind) => !quiet.has(kind))) },
        )
        .filter((group) => group.kinds.size > 0);
      const isDue = (pending: PendingRing | null): pending is PendingRing =>
        pending !== null && Date.now() >= pending.at - REPEAT_TOLERANCE_MILLISECONDS;
      const waiting = pendingRingOf(readStored(repeatKey));
      // The count names only the newest notice. The rest are read when a more urgent one may
      // hide behind it, or when a repeat is due and its notice may have been read meanwhile.
      const mayHide =
        groups.length > 0 &&
        isNewNotice(newest, readStored(heardKey)) &&
        !groups[0]!.kinds.has(newest!.kind);
      const mustCheck = newest !== null && isDue(waiting) && waiting.id !== newest.id;
      const newestOnly = newest === null ? [] : [newest];
      const page = mayHide || mustCheck ? await readUnread() : null;
      // A list read a moment later may miss nothing, but a failed one must not lose the ring.
      const unreadNow = page === null ? newestOnly : [...newestOnly, ...page];

      let isNew = false;
      let chosen: { readonly kind: string; readonly group: RingGroup } | null = null;
      await exclusive(lockName, () => {
        const last = readStored(heardKey);
        isNew = isNewNotice(newest, last);
        writeStored(heardKey, laterNotice(newest?.id ?? null, last));
        const found = noticeToRing(unreadNow, last, groups);
        const pending = pendingRingOf(readStored(repeatKey));
        if (found !== null) {
          chosen = { kind: found.notice.kind, group: found.group };
          const { repeat } = found.group;
          if (repeat !== undefined && repeat.times > 1) {
            const next: PendingRing = {
              id: found.notice.id,
              kind: found.notice.kind,
              left: repeat.times - 1,
              at: Date.now() + repeat.everyMilliseconds,
            };
            writeStored(repeatKey, JSON.stringify(next));
          }
          return;
        }
        if (!isDue(pending)) return;
        const group = groups.find((one) => one.kinds.has(pending.kind));
        // The list could not be read: the notice is taken to be still waiting.
        const waits =
          (mustCheck && page === null) || unreadNow.some((notice) => notice.id === pending.id);
        if (group?.repeat === undefined || !waits) {
          writeStored(repeatKey, null);
          return;
        }
        chosen = { kind: pending.kind, group };
        writeStored(
          repeatKey,
          pending.left > 1
            ? JSON.stringify({
                ...pending,
                left: pending.left - 1,
                at: Date.now() + group.repeat.everyMilliseconds,
              } satisfies PendingRing)
            : null,
        );
      });
      if (isNew) channel.current?.postMessage('rang');
      if (chosen === null) return;
      const { kind, group } = chosen as { readonly kind: string; readonly group: RingGroup };
      await ring(group.soundOf?.(kind) ?? on.tone, group.softer === true ? 0.5 : 1);
    },
    [heardKey, lockName, readUnread, repeatKey, ring, rings, storageName],
  );

  // The badge: poll while the tab is visible or a sound is on; ask at once on return.
  useEffect(() => {
    let stopped = false;
    let ended: 'signed-out' | 'forbidden' | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let silence: ReturnType<typeof setTimeout> | undefined;
    let lastPoll = 0;
    const endedKey = `${storageName}.ended`;

    /** The session is gone: says so once with a short sound, in one tab. */
    async function signedOut() {
      let first = false;
      await exclusive(lockName, () => {
        first = readStored(endedKey) === null;
        writeStored(endedKey, 'yes');
      });
      if (first && !stopped && deviceSound(storageName, rings).on.size > 0) {
        await ring('stopped', 1);
      }
    }

    async function poll() {
      lastPoll = Date.now();
      // From the first unanswered request: a failed answer and one that never comes are alike.
      silence ??= setTimeout(() => {
        if (!stopped && ended === null) setConnection('offline');
      }, OFFLINE_AFTER_MILLISECONDS);
      // A moment later: the first poll runs before the listeners' own effects.
      const others = Promise.resolve().then(() =>
        Promise.all([...listeners.current].map((listener) => listener())),
      );
      const result = await readRoute<{
        readonly unread: number;
        readonly newest: FeedNotice | null;
      }>(latest.current, `${base}/unread-count`);
      if (stopped) return;
      if (!result.ok) {
        const { status } = result.failure;
        if (status !== 401 && status !== 403) return;
        // Signed out, or no longer allowed: stop asking. A signed-out tab asks again when the
        // person comes back to it, so signing in from another tab brings it back.
        clearInterval(timer);
        clearTimeout(silence);
        silence = undefined;
        const before = ended;
        ended = status === 401 ? 'signed-out' : 'forbidden';
        setConnection(status === 401 ? 'signed-out' : 'ok');
        if (status === 401 && before === null) await signedOut();
        return;
      }
      clearTimeout(silence);
      silence = undefined;
      setConnection('ok');
      if (readStored(endedKey) !== null) writeStored(endedKey, null);
      if (ended !== null) {
        ended = null;
        schedule();
      }
      const { unread: count, newest } = result.body;
      if (lastUnread.current !== null && count > lastUnread.current) {
        setAnnouncement(latest.current.announce(count));
      }
      lastUnread.current = count;
      setUnread(count);
      // What the listeners learn decides which kinds are quiet.
      let wait: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        others,
        new Promise((done) => (wait = setTimeout(done, LISTENERS_WAIT_MILLISECONDS))),
      ]);
      clearTimeout(wait);
      if (!stopped) await heard(newest);
    }
    pollRef.current = poll;

    const visible = () => document.visibilityState === 'visible';
    const listens = () => visible() || deviceSound(storageName, rings).on.size > 0;
    function schedule() {
      clearInterval(timer);
      if (stopped || ended !== null || !listens()) return;
      timer = setInterval(() => void poll(), pollMilliseconds);
    }
    function onVisibility() {
      if (visible() && ended !== 'forbidden') void poll();
      if (!listens()) {
        // Nobody listens and nobody looks: silence is then no lost connection.
        clearTimeout(silence);
        silence = undefined;
      }
      schedule();
    }
    function onFocus() {
      // Focus often follows a visibility change; skip it when that poll has just run.
      if (ended !== 'forbidden' && Date.now() - lastPoll > 5_000) void poll();
    }
    function onOnline() {
      if (ended !== 'forbidden' && listens()) void poll();
    }
    function onCheck() {
      if (ended !== 'forbidden') void poll();
      channel.current?.postMessage('changed');
    }
    function onStorage(event: StorageEvent) {
      if (event.key !== null && !event.key.startsWith(`${storageName}.`)) return;
      // Another tab changed this device's sound.
      setDevice((current) => {
        const next = deviceSound(storageName, rings);
        const same =
          next.tone === current.tone &&
          next.volume === current.volume &&
          next.on.size === current.on.size &&
          [...next.on].every((id) => current.on.has(id));
        return same ? current : next;
      });
      if (!visible()) schedule();
    }

    if (typeof BroadcastChannel === 'function') {
      channel.current = new BroadcastChannel(storageName);
      channel.current.onmessage = (event: MessageEvent<unknown>) => {
        const request = ringRequestOf(event.data);
        if (request === null) {
          if (ended !== 'forbidden') void poll();
          return;
        }
        if (!chime.ready()) return;
        void exclusive(lockName, () => {
          const key = `${storageName}.relayed`;
          if (readStored(key) === request.token) return;
          writeStored(key, request.token);
          void chime.play(request.sound, request.gain);
        });
      };
    }
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    window.addEventListener('storage', onStorage);
    window.addEventListener(checkEvent(storageName), onCheck);
    if (listens()) void poll();
    schedule();
    return () => {
      stopped = true;
      clearInterval(timer);
      clearTimeout(silence);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(checkEvent(storageName), onCheck);
      channel.current?.close();
      channel.current = null;
    };
  }, [base, chime, heard, lockName, pollMilliseconds, ring, rings, storageName]);

  // This device's choices, once the page runs in the browser.
  useEffect(() => setDevice(deviceSound(storageName, rings)), [rings, storageName]);

  // Whether the browser still blocks sound on this page.
  useEffect(() => {
    if (!soundOn) {
      setSoundBlocked(false);
      return undefined;
    }
    let done = false;
    const events = ['pointerdown', 'click', 'keydown'] as const;
    const forget = () => {
      for (const event of events) document.removeEventListener(event, unlock);
    };
    // Any click or key on the page lets sound play; the warning then goes away by itself. A touch
    // counts only from its click on some browsers, so it goes on listening until sound is allowed.
    function unlock() {
      void chime.unlock().then((ready) => {
        if (!ready || done) return;
        setSoundBlocked(false);
        forget();
      });
    }
    void chime.unlock().then((ready) => {
      if (done) return;
      setSoundBlocked(!ready);
      if (!ready) for (const event of events) document.addEventListener(event, unlock);
    });
    return () => {
      done = true;
      forget();
    };
  }, [chime, soundOn]);

  function choose(key: string, value: string) {
    writeStored(`${storageName}.${key}`, value);
    setDevice(deviceSound(storageName, rings));
  }

  function setGroup(id: string, on: boolean) {
    choose(id, on ? 'on' : 'off');
    if (on) void chime.unlock().then((ready) => setSoundBlocked(!ready));
  }

  /** The notices are being looked at: an urgent one stops ringing, in every tab. */
  function seen() {
    writeStored(repeatKey, null);
  }

  async function markRead(id: string) {
    await latest.current.call('POST', `${base}/${id}/read`, {}, csrfToken);
    setPage((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === id ? { ...item, read: true } : item)),
    }));
    void pollRef.current();
  }

  async function markAll() {
    setMarkingAll(true);
    const result = await latest.current.call('POST', `${base}/read-all`, {}, csrfToken);
    setMarkingAll(false);
    if (!result.ok) return;
    lastUnread.current = 0;
    setUnread(0);
    void loadList(filter);
  }

  return {
    unread,
    open,
    openDrawer: () => {
      seen();
      setOpen(true);
      void loadList(filter);
    },
    close: () => setOpen(false),
    filter,
    chooseFilter: (next) => {
      setFilter(next);
      void loadList(next);
    },
    page,
    loadMore: () => {
      if (page.next !== null) void loadList(filter, page.next);
    },
    retry: () => void loadList(filter),
    markAll: () => void markAll(),
    markingAll,
    markRead,
    sound: {
      on: soundOn,
      groups: rings.map(({ id }) => ({ id, on: device.on.has(id) })),
      setGroup,
      tone: device.tone,
      setTone: (tone) => choose('tone', tone),
      volume: device.volume,
      setVolume: (volume) => choose('volume', volume),
      test: () =>
        void chime
          .play(device.tone, VOLUME_GAIN[device.volume])
          .then((played) => setSoundBlocked(soundOn && !played)),
      enable: () => void chime.unlock().then((ready) => setSoundBlocked(!ready)),
    },
    problem: !soundOn ? null : connection !== 'ok' ? connection : soundBlocked ? 'blocked' : null,
    checkNow: () => void pollRef.current(),
    onPoll,
    ring,
    announcement,
  };
}
