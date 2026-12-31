'use client';

import { Button } from '@mondapac/ui';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { formatTimeInZone } from '../price/zone-time.ts';
import { forgetSupportVisit, rememberSupportVisit, SUPPORT_CLOSED_PATH } from './support-visit.ts';

const FOCUS_GAP_MS = 10_000;

/** When each visit of this tab ends, by the tab's own clock: a page shown again starts no new time. */
const deadlines = new Map<string, number>();
function deadlineOf(endsAt: string, msLeft: number): number {
  const at = Math.min(deadlines.get(endsAt) ?? Infinity, performance.now() + msLeft);
  deadlines.set(endsAt, at);
  return at;
}

interface SessionNow {
  readonly actingAs?: unknown;
  readonly session?: { readonly absoluteExpiresAt?: string };
}

/**
 * The strip an admin sees on every page of a seller's panel they look at ("Login as Seller",
 * SEL-08, ADR-0088): whose panel it is, that nothing can be changed, when it ends, and Close. One
 * row on a phone. The page leaves by itself when the time is over, so nothing of the store stays on
 * the screen, and loads again when another visit took its place in this browser.
 */
export function SupportBanner({
  storeName,
  adminName,
  endsAt,
  msLeft,
  csrfToken,
}: {
  readonly storeName: string | null;
  readonly adminName: string | null;
  /** ISO 8601, UTC. */
  readonly endsAt: string | null;
  /** The time left when the server made this page. */
  readonly msLeft: number | null;
  readonly csrfToken: string;
}) {
  const t = useTranslations('support-view');
  const locale = useLocale();
  const zone = useTimeZone() ?? 'UTC';
  const [closing, setClosing] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);

  function leave() {
    forgetSupportVisit();
    window.location.assign(SUPPORT_CLOSED_PATH);
  }

  useEffect(rememberSupportVisit, []);
  useEffect(() => {
    if (endsAt === null || msLeft === null) return;
    const left = deadlineOf(endsAt, msLeft) - performance.now();
    const timer = setTimeout(leave, Math.max(0, left));
    return () => clearTimeout(timer);
  }, [endsAt, msLeft]);
  useEffect(() => {
    // The wall clock: it goes on while the computer sleeps.
    let last = Date.now();
    const check = async () => {
      if (Math.abs(Date.now() - last) < FOCUS_GAP_MS) return;
      last = Date.now();
      const answer = await callApi<SessionNow>('GET', 'identity/seller/session');
      if (busy.current) return;
      if (!answer.ok) {
        if (answer.failure.status === 401) leave();
        return;
      }
      const now = answer.body;
      if (now.actingAs == null || now.session?.absoluteExpiresAt !== endsAt) {
        forgetSupportVisit();
        window.location.assign('/');
      }
    };
    // Also after the computer slept: the timer above may have stood still.
    const onSeen = () => {
      if (document.visibilityState === 'visible') void check();
    };
    window.addEventListener('focus', onSeen);
    document.addEventListener('visibilitychange', onSeen);
    return () => {
      window.removeEventListener('focus', onSeen);
      document.removeEventListener('visibilitychange', onSeen);
    };
  }, [endsAt]);

  async function close() {
    if (busy.current) return;
    busy.current = true;
    setClosing(true);
    setFailed(false);
    const result = await callApi('POST', 'identity/seller/sign-out', {}, csrfToken);
    if (result.ok || result.failure.status === 401) {
      leave();
      return;
    }
    busy.current = false;
    setClosing(false);
    setFailed(true);
  }

  const name = (chunks: ReactNode) => <bdi>{chunks}</bdi>;
  const time = endsAt === null ? null : formatTimeInZone(endsAt, zone, locale);
  return (
    <section
      aria-label={t('enter.page-title')}
      data-testid="support-banner"
      className="border-b border-line bg-attention-bg px-4 py-2 text-sm text-attention-fg md:ps-6"
    >
      <div className="flex items-center gap-x-3">
        {/* A phone has one row: the name of the store gives way, never the time. */}
        <p className="m-0 flex min-w-0 flex-1 flex-col leading-tight md:hidden">
          <strong className="truncate font-semibold">
            {storeName === null
              ? t('banner-short-no-store')
              : t.rich('banner-short', { storeName, store: name })}
          </strong>
          {time === null ? null : <span className="truncate">{t('ends-at', { time })}</span>}
        </p>
        <p className="m-0 hidden min-w-0 flex-1 break-words md:block">
          <strong className="font-semibold">
            {adminName === null
              ? storeName === null
                ? null
                : t.rich('banner-no-admin', { storeName, store: name })
              : storeName === null
                ? t.rich('banner-no-store', { admin: adminName, name })
                : t.rich('banner', { storeName, store: name, admin: adminName, name })}
          </strong>{' '}
          {time === null ? t('view-only') : `${t('view-only')} ${t('ends-at', { time })}`}
        </p>
        <Button
          variant="secondary"
          size="sm"
          className="shrink-0"
          loading={closing}
          loadingLabel={t('closing')}
          onClick={() => void close()}
        >
          {t('close')}
        </Button>
      </div>
      {failed ? (
        <p role="alert" className="m-0 mt-1">
          {t('close-failed')}
        </p>
      ) : null}
    </section>
  );
}
