'use client';

import { Banner, Button, Card, PageHeader, Spinner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';

/** The file normally exists about a second after the confirmation. */
const FIRST_CHECK_MS = 1_000;
const CHECK_MS = 2_000;
/** From here on the page says that it takes longer than usual, and asks less often. */
const SLOW_AFTER_MS = 30_000;
const SLOW_CHECK_MS = 10_000;

/**
 * Shown in place of a setup page while the seller's file does not exist yet: the worker creates it
 * from `identity.seller-registered.v1`, a moment after the email is confirmed (ADR-0004 decision 5).
 * It asks until the file is there and then lets the server draw the page that was asked for. It
 * never gives up: after a while it says that something is slow and whom to contact.
 */
export function PreparingAccount({ supportEmail }: { readonly supportEmail: string }) {
  const t = useTranslations('sellers.preparing');
  const router = useRouter();
  const [slow, setSlow] = useState(false);
  const [checking, setChecking] = useState(false);
  const busy = useRef(false);

  const check = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const answer = await callApi<unknown>('GET', 'sellers/my-file');
    busy.current = false;
    // Signed out: the server sends the visitor to sign-in. Any other failure is asked again.
    if (answer.ok || answer.failure.status === 401) router.refresh();
  }, [router]);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  // Goes on after a good answer too: the page drawn next takes this one's place and ends it.
  useEffect(() => {
    const ask = () => {
      if (document.visibilityState === 'visible') void check();
    };
    const first = slow ? undefined : setTimeout(ask, FIRST_CHECK_MS);
    const timer = setInterval(ask, slow ? SLOW_CHECK_MS : CHECK_MS);
    document.addEventListener('visibilitychange', ask);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [check, slow]);

  async function checkNow() {
    setChecking(true);
    await check();
    setChecking(false);
  }

  return (
    <div className="flex max-w-(--mp-size-form-max) flex-col gap-5">
      <PageHeader title={t('title')} />
      {slow ? (
        <Banner tone="attention" title={t('slow-title')}>
          <p>{t('slow-body')}</p>
        </Banner>
      ) : null}
      <Card>
        <p role="status" className="flex items-center gap-3">
          <Spinner />
          <span>{t(slow ? 'still-checking' : 'body')}</span>
        </p>
        {slow ? (
          <div className="flex flex-wrap items-center gap-4">
            <Button variant="secondary" loading={checking} onClick={() => void checkNow()}>
              {t('check-now')}
            </Button>
            {supportEmail === '' ? null : (
              <a
                className="inline-flex min-h-6 items-center font-medium text-link underline"
                href={`mailto:${supportEmail}?subject=${encodeURIComponent(t('contact-subject'))}`}
              >
                {t('contact')}
              </a>
            )}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
