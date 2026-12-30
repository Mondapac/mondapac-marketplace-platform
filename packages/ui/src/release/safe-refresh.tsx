'use client';

import {
  startTransition,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type Context,
  type ReactNode,
} from 'react';
import { hasTypedText, noteTypedText } from './typed-text.ts';

/** Answers the id of the build the server runs now (`app/api/build` of each app). */
const BUILD_PATH = '/api/build';
const TIMEOUT_MS = 3_000;
/** While the server does not answer, how often a waiting refresh asks again (also when back online). */
const ASK_AGAIN_MS = 10_000;
/** A page that refreshes by a timer does not repeat the notice each time; a press always shows it. */
const NOTICE_GAP_MS = 60_000;
/** A refresh this soon after a click (a key press on a button or in a form clicks too) is the reader's own. */
const PRESS_MS = 5_000;

type Build = 'same' | 'other' | 'unknown';

async function serverBuild(buildId: string): Promise<Build> {
  try {
    const answer = await fetch(BUILD_PATH, {
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // This build has the path, so a server without it runs another one (an older release put back).
    if (answer.status === 404) return 'other';
    if (!answer.ok) return 'unknown';
    return (await answer.text()) === buildId ? 'same' : 'other';
  } catch {
    return 'unknown';
  }
}

let held = false;

/** Whether the last refresh was held back, so what the page shows is older than what was asked for. */
export const isRefreshHeld = (): boolean => held;

/**
 * Keeps typed text through `router.refresh()`. Next.js turns a refresh into a full page load in a tab
 * from before a release, and also while the server does not answer. For everything inside, a refresh on
 * a page with typed text first asks which build the server runs:
 * - this one: the refresh runs;
 * - another one: the page stays and `onHeld` tells the reader;
 * - no answer: the page stays and the refresh waits quietly until the server answers.
 * A page with no typed text refreshes as always.
 *
 * `router` is Next's `AppRouterContext`, handed in because this package does not know Next.js.
 */
export function SafeRefresh<Router extends { refresh: () => void }>({
  router: RouterContext,
  buildId,
  onHeld,
  children,
}: {
  readonly router: Context<Router | null>;
  /** The build this tab runs. */
  readonly buildId: string;
  readonly onHeld: () => void;
  readonly children: ReactNode;
}) {
  const router = useContext(RouterContext);
  const latest = useRef(onHeld);
  useEffect(() => {
    latest.current = onHeld;
  });
  useEffect(() => noteTypedText(), []);
  const pressedAt = useRef(-Infinity);
  useEffect(() => {
    const press = () => {
      pressedAt.current = Date.now();
    };
    document.addEventListener('click', press, true);
    return () => document.removeEventListener('click', press, true);
  }, []);
  const { safe, stop } = useMemo(() => {
    let toldAt = -Infinity;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stops = 0;
    const stop = () => {
      stops += 1;
      clearTimeout(timer);
      window.removeEventListener('online', askAgain);
      held = false;
    };
    const run = () => {
      stop();
      startTransition(() => router?.refresh());
    };
    const ask = async () => {
      const before = stops;
      const build = await serverBuild(buildId);
      if (build === 'same') return run();
      // Refreshed or gone while it asked: nothing waits any more.
      if (stops !== before) return;
      held = true;
      clearTimeout(timer);
      if (build === 'unknown') {
        window.addEventListener('online', askAgain);
        timer = setTimeout(askAgain, ASK_AGAIN_MS);
        return;
      }
      window.removeEventListener('online', askAgain);
      const pressed = Date.now() - pressedAt.current < PRESS_MS;
      if (!pressed && Date.now() - toldAt < NOTICE_GAP_MS) return;
      toldAt = Date.now();
      latest.current();
    };
    // Not in a transition: a long wait for the server must not hold back the page's other moves.
    function askAgain() {
      clearTimeout(timer);
      void ask();
    }
    const refresh = () => {
      if (!hasTypedText()) {
        stop();
        router?.refresh();
        return;
      }
      // An async transition: a caller that shows "pending" around its refresh keeps showing it.
      startTransition(ask);
    };
    return { safe: router === null ? null : { ...router, refresh }, stop };
  }, [router, buildId]);
  useEffect(() => stop, [stop]);
  return <RouterContext value={safe}>{children}</RouterContext>;
}
