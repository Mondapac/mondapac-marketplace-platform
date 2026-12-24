'use client';

import {
  Banner,
  Button,
  PreviewModal,
  SegmentedControl,
  Spinner,
  type PreviewSize,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { callApi } from '../../api/client.ts';
import { detailRef, pageApiPath, type PageDetail } from './page-types.ts';

export type PreviewVersion = 'draft' | 'published';

/** One earlier (or the live) version of the page, asked for by its id from the Versions tab. */
export interface PreviewByVersion {
  readonly versionId: string;
  readonly versionNo: number;
}

const SIZES: readonly PreviewSize[] = ['desktop', 'tablet', 'mobile'];

/** The API's answer: a one-time address on the buyer site (15 minutes, one use). */
interface PreviewLink {
  readonly url: string;
  readonly expiresAt: string;
  readonly version: PreviewVersion | 'earlier';
  readonly versionNo: number;
}

type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly url: string }
  | { readonly state: 'failed'; readonly reason: 'unavailable' | 'not-available' | 'other' };

export const previewPath = (page: string): string => `${pageApiPath(page)}/preview`;

/**
 * The buyer site origin the panel's Content-Security-Policy lets a frame load (`frame-src`, from
 * PANEL_STOREFRONT_ORIGIN), or null: none. Given once by the page editor's server route.
 */
const FrameOrigin = createContext<string | null>(null);

export function PreviewFrameOrigin({
  origin,
  children,
}: {
  readonly origin: string | null;
  readonly children: ReactNode;
}) {
  return <FrameOrigin.Provider value={origin}>{children}</FrameOrigin.Provider>;
}

/** The frame origin above, for the other previews of the Content pages (the popup's). */
export const usePreviewFrameOrigin = (): string | null => useContext(FrameOrigin);

/**
 * Whether the panel may frame a link: only on the one origin its policy allows. A Market whose
 * buyer site is elsewhere (or a panel with no buyer origin) gets Open in new tab only, with a note,
 * never a frame the browser would block without a word (Hassan, PR 2097 review better 3).
 */
export function framesIn(url: string, frameOrigin: string | null): boolean {
  return frameOrigin !== null && new URL(url).origin === frameOrigin;
}

/**
 * The pages the buyer site's preview route draws (the API decides too): landing pages, the home
 * page and the information pages. Other system pages draw a list (a category, search) and have no
 * preview yet; the plan pages get theirs with their drawing (registry `notDrawnYet`, membership PR
 * 1.5): their link would open an error on the site today.
 */
export const canPreviewPage = (page: PageDetail): boolean =>
  page.status !== 'archived' &&
  (page.kind === 'dynamic' || page.systemKey === 'home' || page.templateKey === 'system.info');

/** The versions there are to preview: the draft (when there is one) and what buyers see. */
export function previewVersions(page: PageDetail): PreviewVersion[] {
  const versions: PreviewVersion[] = [];
  if (page.hasDraft && page.draft.versionNo !== null) versions.push('draft');
  if (page.publishedVersionNo !== null) versions.push('published');
  return versions;
}

/**
 * Only an address of the buyer site is framed or opened: http(s), with no user part. The admin's
 * Content-Security-Policy frame-src (PANEL_STOREFRONT_ORIGIN) decides which origin may load.
 */
export function previewUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username !== '' || url.password !== '') return null;
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Preview, a secondary button beside Publish (page editor design section 6): the real buyer site in
 * a frame at Desktop, Tablet or Phone width, of the draft or the published version. Each opening,
 * each change of version and Open in new tab asks the API for a new one-time link: a link works
 * once and for 15 minutes, so it is never reused.
 */
export function PagePreview({
  page,
  csrfToken,
  only,
  onClose,
}: {
  readonly page: PageDetail;
  readonly csrfToken: string;
  /**
   * Set by the Versions tab: this one version, opened at once with no button of its own, and
   * `onClose` called when the window closes.
   */
  readonly only?: PreviewByVersion;
  readonly onClose?: () => void;
}) {
  const t = useTranslations('content.pages.preview');
  const router = useRouter();
  const frameOrigin = usePreviewFrameOrigin();
  const versions = only === undefined ? previewVersions(page) : [];
  const [open, setOpen] = useState(only !== undefined);
  const [version, setVersion] = useState<PreviewVersion>(versions[0] ?? 'published');
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [tabProblem, setTabProblem] = useState(false);
  // Only the latest request draws: a slow answer for an earlier version is dropped.
  const latest = useRef(0);
  const ref = detailRef(page);

  const mint = useCallback(
    async (chosen: PreviewVersion): Promise<string | (Load & { state: 'failed' }) | null> => {
      const result = await callApi<PreviewLink>(
        'POST',
        previewPath(ref),
        only === undefined ? { version: chosen } : { versionId: only.versionId },
        csrfToken,
      );
      if (result.ok) {
        const url = previewUrl(result.body.url);
        return url ?? { state: 'failed', reason: 'other' };
      }
      if (result.failure.status === 401) {
        router.replace('/session-ended');
        return null;
      }
      if (result.failure.code === 'storefront.preview-unavailable') {
        return { state: 'failed', reason: 'unavailable' };
      }
      if (result.failure.code === 'storefront.preview-not-available') {
        return { state: 'failed', reason: 'not-available' };
      }
      return { state: 'failed', reason: 'other' };
    },
    [csrfToken, only, ref, router],
  );

  const show = useCallback(
    async (chosen: PreviewVersion) => {
      const call = ++latest.current;
      setVersion(chosen);
      setTabProblem(false);
      setLoad({ state: 'loading' });
      const answer = await mint(chosen);
      if (call !== latest.current || answer === null) return;
      setLoad(typeof answer === 'string' ? { state: 'ready', url: answer } : answer);
    },
    [mint],
  );

  async function openInNewTab() {
    setTabProblem(false);
    // Opened at once, inside the press, so no popup blocker stops it; the address follows.
    const tab = window.open('about:blank', '_blank');
    if (tab === null) {
      setTabProblem(true);
      return;
    }
    tab.opener = null;
    const answer = await mint(version);
    if (typeof answer === 'string') {
      tab.location.replace(answer);
    } else {
      tab.close();
      if (answer !== null) setTabProblem(true);
    }
  }

  function close() {
    latest.current += 1;
    setOpen(false);
    onClose?.();
  }

  // The Versions tab opens its window at once, once.
  const started = useRef(false);
  useEffect(() => {
    if (only === undefined || started.current) return;
    started.current = true;
    void show('published');
  }, [only, show]);

  if (!canPreviewPage(page) || (only === undefined && versions.length === 0)) return null;

  return (
    <>
      {only === undefined ? (
        <Button
          variant="secondary"
          onClick={() => {
            setOpen(true);
            void show(versions[0] ?? 'published');
          }}
        >
          {t('open')}
        </Button>
      ) : null}
      {open ? (
        <PreviewModal<PreviewSize>
          open
          onClose={close}
          title={
            only === undefined
              ? t('title', { title: page.title })
              : t('title-version', { title: page.title, n: only.versionNo })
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
            <>
              {only !== undefined ? (
                <span className="text-sm text-fg-muted">
                  {t('only-version', { n: only.versionNo })}
                </span>
              ) : versions.length > 1 ? (
                <SegmentedControl
                  label={t('version')}
                  value={version}
                  options={versions.map((each) => ({ value: each, label: t(each) }))}
                  onChange={(value) => void show(value as PreviewVersion)}
                />
              ) : (
                <span className="text-sm text-fg-muted">{t(`only-${version}`)}</span>
              )}
              <Button variant="secondary" onClick={() => void openInNewTab()}>
                {t('new-tab')}
              </Button>
            </>
          }
          unsavedNote={tabProblem ? undefined : t('one-use')}
        >
          {(size) => (
            <div className="flex flex-col gap-3">
              {tabProblem ? <Banner tone="critical">{t('new-tab-failed')}</Banner> : null}
              {load.state === 'loading' ? (
                <p
                  role="status"
                  className="m-0 flex h-[70dvh] items-center justify-center gap-2 text-sm text-fg-muted"
                >
                  <Spinner />
                  {t('loading')}
                </p>
              ) : load.state === 'failed' ? (
                <Banner tone={load.reason === 'not-available' ? 'info' : 'critical'}>
                  {t(`failed-${load.reason}`)}
                </Banner>
              ) : !framesIn(load.url, frameOrigin) ? (
                <Banner tone="info">{t('no-frame')}</Banner>
              ) : (
                <iframe
                  // A new link draws a new frame; a change of size keeps the frame (the link is spent).
                  key={load.url}
                  src={load.url}
                  title={t('frame', {
                    title: page.title,
                    size: t(size === 'mobile' ? 'phone' : size),
                  })}
                  sandbox="allow-scripts allow-same-origin allow-popups"
                  referrerPolicy="no-referrer"
                  className="block h-[70dvh] w-full rounded-md border border-line bg-surface"
                />
              )}
            </div>
          )}
        </PreviewModal>
      ) : null}
    </>
  );
}
