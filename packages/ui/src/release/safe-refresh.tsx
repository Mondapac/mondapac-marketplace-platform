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
const TIMEOUT_MS = 5_000;
/** A page that refreshes by a timer does not repeat the notice each time. */
const NOTICE_GAP_MS = 60_000;

async function sameBuild(buildId: string): Promise<boolean> {
  try {
    const answer = await fetch(BUILD_PATH, {
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return answer.ok && (await answer.text()) === buildId;
  } catch {
    return false;
  }
}

/**
 * Keeps typed text through `router.refresh()`. In a tab from before a release (or while the server does
 * not answer) Next.js turns a refresh into a full page load, which nobody asked for. For everything
 * inside, a refresh on a page with typed text first asks whether the server still runs this build; if
 * not, the page stays and `onHeld` tells the reader. A page with no typed text refreshes as always.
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
  const safe = useMemo(() => {
    if (router === null) return null;
    let toldAt = -Infinity;
    const refresh = () => {
      if (!hasTypedText()) {
        router.refresh();
        return;
      }
      // An async transition: a caller that shows "pending" around its refresh keeps showing it.
      startTransition(async () => {
        if (await sameBuild(buildId)) {
          startTransition(() => router.refresh());
          return;
        }
        if (Date.now() - toldAt < NOTICE_GAP_MS) return;
        toldAt = Date.now();
        latest.current();
      });
    };
    return { ...router, refresh };
  }, [router, buildId]);
  return <RouterContext value={safe}>{children}</RouterContext>;
}
