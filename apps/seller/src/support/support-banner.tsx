'use client';

import { Button } from '@mondapac/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';

/** Where the panel goes after Close: the page says that the visit has ended. */
export const SUPPORT_CLOSED_PATH = '/support-session?closed=1';

/**
 * The strip an admin sees on every page of a seller's panel they look at ("Login as Seller",
 * SEL-08, ADR-0088): whose panel it is, that nothing can be changed, when it ends, and Close. The
 * page leaves by itself when the time is over, so nothing of the store stays on the screen.
 */
export function SupportBanner({
  storeName,
  adminName,
  endsAt,
  csrfToken,
}: {
  readonly storeName: string | null;
  readonly adminName: string | null;
  /** ISO 8601, UTC. */
  readonly endsAt: string | null;
  readonly csrfToken: string;
}) {
  const t = useTranslations('support-view');
  const format = useFormatter();
  const [closing, setClosing] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    if (endsAt === null) return;
    const timer = setTimeout(
      () => window.location.assign(SUPPORT_CLOSED_PATH),
      Math.max(0, Date.parse(endsAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [endsAt]);

  async function close() {
    if (busy.current) return;
    busy.current = true;
    setClosing(true);
    setFailed(false);
    const result = await callApi('POST', 'identity/seller/sign-out', {}, csrfToken);
    if (result.ok || result.failure.status === 401) {
      window.location.assign(SUPPORT_CLOSED_PATH);
      return;
    }
    busy.current = false;
    setClosing(false);
    setFailed(true);
  }

  const admin = adminName ?? t('support');
  return (
    <section
      aria-label={t('enter.page-title')}
      data-testid="support-banner"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-attention-bg px-4 py-2 text-sm md:ps-6 text-attention-fg"
    >
      <p className="m-0 min-w-0 flex-1 basis-64 break-words">
        <strong className="font-semibold">
          {storeName === null
            ? t('banner-no-store', { admin })
            : t.rich('banner', {
                storeName,
                store: (chunks) => <bdi>{chunks}</bdi>,
                admin,
              })}
        </strong>{' '}
        {endsAt === null
          ? null
          : t('view-only', {
              time: format.dateTime(new Date(endsAt), {
                hour: 'numeric',
                minute: '2-digit',
                timeZoneName: 'short',
              }),
            })}
        {failed ? (
          <span role="alert" className="block">
            {t('close-failed')}
          </span>
        ) : null}
      </p>
      <Button
        variant="secondary"
        loading={closing}
        loadingLabel={t('closing')}
        onClick={() => void close()}
      >
        {t('close')}
      </Button>
    </section>
  );
}
