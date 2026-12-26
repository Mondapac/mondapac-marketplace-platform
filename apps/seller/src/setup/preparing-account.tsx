'use client';

import { Button, Card, PageHeader, Spinner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { expectNextHeading } from './heading-focus.tsx';

/** The file normally exists about a second after the confirmation. */
const FIRST_CHECK_MS = 1_000;
const CHECK_MS = 2_000;
/** From here on the page says that it takes longer than usual, and asks less often. */
const SLOW_AFTER_MS = 30_000;
const SLOW_CHECK_MS = 10_000;
/** A request without an answer by then is given up, so that it cannot hold back the next one. */
const DEADLINE_MS = 8_000;

/**
 * Shown in place of a setup page while the seller's file does not exist yet: the worker creates it
 * from `identity.seller-registered.v1`, a moment after the email is confirmed (ADR-0004 decision 5).
 * It asks until the file is there and then lets the server draw the page that was asked for. It
 * never gives up: after a while it says that something is slow and whom to contact.
 */
export function PreparingAccount({ supportEmail }: { readonly supportEmail: string }) {
  const t = useTranslations('sellers.preparing');
  const router = useRouter();
  const [late, setLate] = useState(false);
  const [missed, setMissed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [notYet, setNotYet] = useState(false);
  const running = useRef<AbortController | null>(null);
  // Only after an answer: a tab that was hidden all the time has not asked yet.
  const slow = late && missed;

  /** Asks once; true when the file is there. A newer check or leaving the page ends this one. */
  const check = useCallback(async (): Promise<boolean> => {
    const mine = new AbortController();
    running.current = mine;
    const deadline = setTimeout(() => mine.abort(), DEADLINE_MS);
    const answer = await callApi<unknown>(
      'GET',
      'sellers/my-file',
      undefined,
      undefined,
      mine.signal,
    );
    clearTimeout(deadline);
    if (running.current !== mine) return false;
    running.current = null;
    // Signed out: the server sends the visitor to sign-in. Any other failure is asked again.
    if (answer.ok || answer.failure.status === 401) {
      expectNextHeading();
      router.refresh();
      return true;
    }
    setMissed(true);
    return false;
  }, [router]);

  useEffect(() => {
    const timer = setTimeout(() => setLate(true), SLOW_AFTER_MS);
    return () => {
      clearTimeout(timer);
      const left = running.current;
      running.current = null;
      left?.abort();
    };
  }, []);

  // Goes on after a good answer too: the page drawn next takes this one's place and ends it.
  useEffect(() => {
    const ask = () => {
      if (document.visibilityState === 'visible' && running.current === null) void check();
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
    const before = running.current;
    running.current = null;
    before?.abort();
    setNotYet(false);
    setChecking(true);
    const found = await check();
    setChecking(false);
    setNotYet(!found);
  }

  return (
    <div className="mx-auto flex w-full max-w-(--mp-size-form-max) flex-col gap-5 px-4 py-6 md:py-12">
      <PageHeader title={t('title')} />
      <Card>
        {/* The one live region of the page: what changes is said once. */}
        <div role="status" className="flex items-start gap-3">
          <Spinner className="mt-1" />
          {slow ? (
            <div className="flex flex-col gap-1">
              <p className="font-semibold">{t('slow-title')}</p>
              <p>{t(supportEmail === '' ? 'slow-body-no-contact' : 'slow-body')}</p>
              {notYet ? <p>{t('not-yet')}</p> : null}
            </div>
          ) : (
            <p>{t('body')}</p>
          )}
        </div>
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
