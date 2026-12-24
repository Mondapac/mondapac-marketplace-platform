'use client';

import { Banner, Button, PreviewModal, Select, Spinner, type PreviewSize } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { framesIn, previewUrl, usePreviewFrameOrigin } from '../pages/page-preview.tsx';
import { sliderApiPath } from './slider-types.ts';

const SIZES: readonly PreviewSize[] = ['desktop', 'tablet', 'mobile'];

/** A page that holds the slider; `blocked`: why it has no preview (null: it has one). */
export interface SliderPage {
  readonly id: string;
  readonly title: string;
  /** The page version a preview draws. */
  readonly version: 'published' | 'draft';
  readonly blocked: 'module-off' | 'page-kind' | null;
}

/** The API's answer: a one-time address on the buyer site (15 minutes, one use). */
interface PreviewLink {
  readonly url: string;
  /** The slider version it shows. */
  readonly version: number;
}

type Failure = 'unavailable' | 'not-available' | 'other';
type Pages =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | { readonly state: 'ready'; readonly pages: readonly SliderPage[] };
type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly url: string; readonly version: number }
  | { readonly state: 'failed'; readonly reason: Failure };

/**
 * Preview page (slider design v5, section 6): the buyer-site page that holds the slider, in a
 * frame, with the slider's saved draft on it. With several pages the admin chooses one. Each
 * opening, each change of page and Open in new tab asks the API for a new link: a link works once.
 * Mount it to open it.
 */
export function SliderPagePreview({
  slider,
  unsaved,
  csrfToken,
  onClose,
}: {
  readonly slider: { readonly id: string; readonly name: string };
  /** The screen holds changes that are not saved: the site cannot show them. */
  readonly unsaved: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.sliders.page-preview');
  const router = useRouter();
  const frameOrigin = usePreviewFrameOrigin();
  const [listed, setListed] = useState<Pages>({ state: 'loading' });
  const [chosen, setChosen] = useState<string | null>(null);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [tabProblem, setTabProblem] = useState(false);
  // Only the latest request draws: a slow answer for an earlier page is dropped.
  const latest = useRef(0);
  const base = sliderApiPath(slider.id);

  /** A new link, why there is none, or null (signed out). */
  const mint = useCallback(
    async (pageId: string): Promise<PreviewLink | Failure | null> => {
      const result = await callApi<PreviewLink>(
        'POST',
        `${base}/page-preview`,
        { pageId },
        csrfToken,
      );
      if (result.ok) {
        const url = previewUrl(result.body.url);
        return url === null ? 'other' : { url, version: result.body.version };
      }
      if (result.failure.status === 401) {
        router.replace('/session-ended');
        return null;
      }
      if (result.failure.code === 'storefront.preview-unavailable') return 'unavailable';
      if (result.failure.code === 'storefront.preview-not-available') return 'not-available';
      return 'other';
    },
    [base, csrfToken, router],
  );

  const show = useCallback(
    async (pageId: string) => {
      const call = ++latest.current;
      setChosen(pageId);
      setTabProblem(false);
      setLoad({ state: 'loading' });
      const answer = await mint(pageId);
      if (call !== latest.current || answer === null) return;
      setLoad(
        typeof answer === 'string'
          ? { state: 'failed', reason: answer }
          : { state: 'ready', ...answer },
      );
    },
    [mint],
  );

  const read = useCallback(async () => {
    setListed({ state: 'loading' });
    const result = await callApi<{ readonly pages: readonly SliderPage[] }>('GET', `${base}/pages`);
    if (!result.ok) {
      if (result.failure.status === 401) router.replace('/session-ended');
      else setListed({ state: 'failed' });
      return;
    }
    const { pages } = result.body;
    setListed({ state: 'ready', pages });
    const first = pages.find((page) => page.blocked === null);
    if (first !== undefined) void show(first.id);
  }, [base, router, show]);

  // Once, as the window opens.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void read();
  }, [read]);

  async function openInNewTab() {
    if (chosen === null) return;
    setTabProblem(false);
    // Opened at once, inside the press, so no popup blocker stops it; the address follows.
    const tab = window.open('about:blank', '_blank');
    if (tab === null) {
      setTabProblem(true);
      return;
    }
    tab.opener = null;
    const answer = await mint(chosen);
    if (answer !== null && typeof answer !== 'string') {
      tab.location.replace(answer.url);
    } else {
      tab.close();
      if (answer !== null) setTabProblem(true);
    }
  }

  const pages = listed.state === 'ready' ? listed.pages : [];
  const open = pages.filter((page) => page.blocked === null);
  const blocked = pages.filter((page) => page.blocked !== null);
  const page = open.find(({ id }) => id === chosen);

  return (
    <PreviewModal<PreviewSize>
      open
      onClose={() => {
        latest.current += 1;
        onClose();
      }}
      title={t('title', { name: slider.name })}
      state={
        page === undefined || load.state !== 'ready'
          ? undefined
          : t(`state-${page.version}`, { page: page.title, n: load.version })
      }
      devices={SIZES}
      labels={{
        desktop: t('desktop'),
        tablet: t('tablet'),
        mobile: t('phone'),
        device: t('device'),
        close: t('close'),
      }}
      toolbar={
        page === undefined ? undefined : (
          <>
            {open.length === 1 ? null : (
              <div className="min-w-48">
                <Select
                  label={t('page')}
                  value={page.id}
                  options={open.map(({ id, title }) => ({ value: id, label: title }))}
                  onChange={(event) => void show(event.target.value)}
                />
              </div>
            )}
            <Button variant="secondary" onClick={() => void openInNewTab()}>
              {t('new-tab')}
            </Button>
          </>
        )
      }
      unsavedNote={page === undefined ? undefined : t('one-use')}
    >
      {(size) => (
        <div className="flex flex-col gap-3">
          {unsaved && page !== undefined ? <Banner tone="attention">{t('unsaved')}</Banner> : null}
          {tabProblem ? <Banner tone="critical">{t('new-tab-failed')}</Banner> : null}
          {listed.state === 'failed' ? (
            <Retry text={t('failed-other')} label={t('retry')} onRetry={() => void read()} />
          ) : listed.state === 'ready' && open.length === 0 ? (
            <Banner tone="info">
              {t(pages.length === 0 ? 'no-pages' : 'none-open')}{' '}
              <Link href="/content/pages" className="text-accent underline">
                {t('to-pages')}
              </Link>
            </Banner>
          ) : load.state === 'failed' ? (
            load.reason === 'unavailable' ? (
              <Banner tone="critical">{t('failed-unavailable')}</Banner>
            ) : (
              // The pages are read again: this one may no longer hold the slider.
              <Retry
                text={t(`failed-${load.reason}`)}
                label={t('retry')}
                onRetry={() => void read()}
              />
            )
          ) : load.state === 'loading' ? (
            <p
              role="status"
              className="m-0 flex h-[70dvh] items-center justify-center gap-2 text-sm text-fg-muted"
            >
              <Spinner />
              {t('loading')}
            </p>
          ) : !framesIn(load.url, frameOrigin) ? (
            <Banner tone="info">{t('no-frame')}</Banner>
          ) : (
            <iframe
              // A new link draws a new frame; a change of size keeps the frame (the link is spent).
              key={load.url}
              src={load.url}
              title={t('frame', {
                page: page?.title ?? '',
                size: t(size === 'mobile' ? 'phone' : size),
              })}
              sandbox="allow-scripts allow-same-origin allow-popups"
              referrerPolicy="no-referrer"
              className="block h-[70dvh] w-full rounded-md border border-line bg-surface"
            />
          )}
          {blocked.length === 0 ? null : (
            <div className="text-sm text-fg-muted">
              <p className="m-0">{t('blocked')}</p>
              <ul className="m-0 list-disc ps-5">
                {blocked.map(({ id, title, blocked: why }) => (
                  <li key={id}>{t(`blocked-${why ?? 'page-kind'}`, { page: title })}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </PreviewModal>
  );
}

function Retry({
  text,
  label,
  onRetry,
}: {
  readonly text: string;
  readonly label: string;
  readonly onRetry: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-3">
      <Banner tone="critical">{text}</Banner>
      <Button variant="secondary" onClick={onRetry}>
        {label}
      </Button>
    </div>
  );
}
