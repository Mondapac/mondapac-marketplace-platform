'use client';

import { Banner, Button, PreviewModal, Select, Spinner, useWidth } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { framesIn, previewUrl, usePreviewFrameOrigin } from '../pages/page-preview.tsx';
import {
  POPUP_PREVIEW_PATH,
  savedSubject,
  type PopupPreviewLink,
  type PreviewPage,
  type PreviewSubject,
} from './popup-preview-subject.ts';
import { POPUPS_API_PATH, type PopupDetail } from './popup-types.ts';

type Device = 'desktop' | 'mobile';
type FailReason = 'unavailable' | 'not-available' | 'page' | 'gone' | 'other';
type FieldProblem = { readonly path: string; readonly code: string };
type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'ready'; readonly link: PopupPreviewLink }
  | { readonly state: 'failed'; readonly reason: FailReason };

/** The real screens the site is drawn at; the frame is then scaled to fit the window. */
const SCREEN: Readonly<Record<Device, { width: number; min: number; max: number }>> = {
  desktop: { width: 1280, min: 720, max: 900 },
  mobile: { width: 390, min: 667, max: 844 },
};
/** A site that has not answered by then is treated as a failure (a frame says nothing itself). */
export const FRAME_PATIENCE_MS = 20_000;

/** English, the language every popup is written in. */
const DEFAULT_LANGUAGE = 'en';

/** The English name of a language code, or the code itself. */
export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** How big the frame is and how much it is scaled down, for the room there is. */
export function fitFrame(device: Device, roomWidth: number, roomHeight: number) {
  const { width, min, max } = SCREEN[device];
  const byWidth = Math.min(1, roomWidth / width);
  const height = Math.round(Math.min(max, Math.max(min, roomHeight / byWidth)));
  return { width, height, scale: Math.min(byWidth, roomHeight / height) };
}

/**
 * The Preview window of a popup (popup upgrade design section 5.3, PR 2.3): the buyer site itself
 * in a frame, at a real desktop or phone size, with the popup shown at once. Each opening, each
 * change of page or language, Show again and Open on site ask the API for a new link: a link works once.
 */
export function PopupPreviewWindow({
  name,
  subject,
  failed = false,
  csrfToken,
  onClose,
  onRetry,
  onRefused,
}: {
  readonly name: string;
  /** Null while the popup is still being read. */
  readonly subject: PreviewSubject | null;
  /** The popup could not be read; `onRetry` reads it again. */
  readonly failed?: boolean;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onRetry?: () => void;
  /** The API refused fields of the unsaved form: the editor closes the window and marks them. */
  readonly onRefused?: (problems: readonly FieldProblem[]) => void;
}) {
  const t = useTranslations('content.popups.preview');
  const router = useRouter();
  const frameOrigin = usePreviewFrameOrigin();
  const [chosen, setChosen] = useState(0);
  const [language, setLanguage] = useState(DEFAULT_LANGUAGE);
  // The languages the last answer named: a failed read keeps the choice in place.
  const [languages, setLanguages] = useState<readonly string[]>([]);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [tabProblem, setTabProblem] = useState(false);
  // On a phone the window starts at the phone size: the desktop one is tiny there.
  const [small] = useState(() => window.innerWidth < 640);
  // Only the latest request draws: a slow answer for an earlier page is dropped.
  const latest = useRef(0);

  const mint = useCallback(
    async (
      of: PreviewSubject,
      page: PreviewPage,
      asked: string,
    ): Promise<PopupPreviewLink | FailReason | null> => {
      const result = await callApi<PopupPreviewLink>(
        'POST',
        POPUP_PREVIEW_PATH,
        { ...of.request, page, ...(asked === DEFAULT_LANGUAGE ? {} : { language: asked }) },
        csrfToken,
      );
      if (result.ok) {
        const url = previewUrl(result.body.url);
        return url === null ? 'other' : { ...result.body, url };
      }
      const { failure } = result;
      if (failure.status === 401) {
        router.replace('/session-ended');
        return null;
      }
      if (failure.code === 'storefront.preview-unavailable') return 'unavailable';
      if (failure.code === 'storefront.preview-not-available') return 'not-available';
      if (failure.code === 'storefront.popup-not-found') return 'gone';
      const problems = failure.code === 'validation.failed' ? (failure.details?.fields ?? []) : [];
      if (problems.some(({ path }) => path === 'page' || path.startsWith('page.'))) return 'page';
      if (problems.length > 0 && 'draft' in of.request && onRefused !== undefined) {
        onRefused(problems);
        return null;
      }
      return 'other';
    },
    [csrfToken, onRefused, router],
  );

  const show = useCallback(
    async (of: PreviewSubject, index: number, asked: string) => {
      const call = ++latest.current;
      setChosen(index);
      setLanguage(asked);
      setTabProblem(false);
      setLoad({ state: 'loading' });
      const answer = await mint(of, of.pages[index] ?? { kind: 'home' }, asked);
      if (call !== latest.current || answer === null) return;
      if (typeof answer !== 'string') setLanguages(answer.languages ?? []);
      setLoad(
        typeof answer === 'string'
          ? { state: 'failed', reason: answer }
          : { state: 'ready', link: answer },
      );
    },
    [mint],
  );

  // The first link, once, as soon as there is something to show.
  const started = useRef(false);
  useEffect(() => {
    if (subject === null || started.current) return;
    started.current = true;
    void show(subject, 0, DEFAULT_LANGUAGE);
  }, [subject, show]);

  const frameFailed = useCallback(() => setLoad({ state: 'failed', reason: 'other' }), []);

  async function openOnSite() {
    if (subject === null) return;
    setTabProblem(false);
    // Opened at once, inside the press, so no popup blocker stops it; the address follows.
    const tab = window.open('about:blank', '_blank');
    if (tab === null) {
      setTabProblem(true);
      return;
    }
    tab.opener = null;
    const answer = await mint(subject, subject.pages[chosen] ?? { kind: 'home' }, language);
    if (answer !== null && typeof answer !== 'string') {
      tab.location.replace(answer.url);
    } else {
      tab.close();
      if (answer !== null) setTabProblem(true);
    }
  }

  const shown: Load = failed ? { state: 'failed', reason: 'other' } : load;
  const offer = shown.state === 'ready' ? shown.link.offer : 'none';
  const translation = shown.state === 'ready' ? (shown.link.translation ?? null) : null;
  const labelOf = (page: PreviewPage): string =>
    page.id === undefined
      ? t(`page.${page.kind}`)
      : t(`page-id.${page.kind === 'product' ? 'product' : 'category'}`, {
          id: page.id.slice(-6),
        });

  return (
    <PreviewModal<Device>
      open
      layout="sheet"
      onClose={onClose}
      title={t('title', { name })}
      state={
        subject === null
          ? undefined
          : t(
              `state.${subject.state.kind}`,
              'version' in subject.state ? { version: subject.state.version } : {},
            )
      }
      startOn={small || subject?.devices === 'mobile' ? 'mobile' : 'desktop'}
      labels={{
        desktop: t('device-desktop'),
        mobile: t('device-mobile'),
        device: t('device'),
        close: t('close'),
      }}
      toolbar={
        subject === null ? undefined : (
          <>
            {subject.pages.length === 1 ? (
              <span className="py-1.5 text-sm text-fg-muted">
                {t('shown-on', { page: labelOf(subject.pages[0]!) })}
              </span>
            ) : (
              <div className="min-w-48">
                <Select
                  label={t('show-on')}
                  value={String(chosen)}
                  options={subject.pages.map((page, index) => ({
                    value: String(index),
                    label: labelOf(page),
                  }))}
                  onChange={(event) => void show(subject, Number(event.target.value), language)}
                />
              </div>
            )}
            {languages.length === 0 ? null : (
              <div className="min-w-40">
                <Select
                  label={t('language')}
                  value={language}
                  options={[DEFAULT_LANGUAGE, ...languages].map((code) => ({
                    value: code,
                    label: languageName(code),
                  }))}
                  onChange={(event) => void show(subject, chosen, event.target.value)}
                />
              </div>
            )}
          </>
        )
      }
      footerNote={
        <>
          {t('only')}
          {offer === 'none' || offer === 'live' ? null : <> {t(`offer.${offer}`)}</>}
        </>
      }
      footerActions={
        <>
          <Button
            variant="secondary"
            disabled={subject === null || shown.state !== 'ready'}
            onClick={() => {
              if (subject !== null) void show(subject, chosen, language);
            }}
          >
            {t('show-again')}
          </Button>
          <Button variant="secondary" disabled={subject === null} onClick={() => void openOnSite()}>
            {t('open-on-site')}
          </Button>
        </>
      }
    >
      {(device) => (
        <div className="flex flex-col gap-3">
          {tabProblem ? <Banner tone="critical">{t('tab-failed')}</Banner> : null}
          {subject !== null && subject.devices !== 'all' && subject.devices !== device ? (
            <Banner tone="info">{t(`not-on.${device}`)}</Banner>
          ) : null}
          {translation === 'none' || translation === 'some' ? (
            <Banner tone="info">
              {t(`translation.${translation}`, { language: languageName(language) })}
            </Banner>
          ) : null}
          {subject?.otherPages === true ? (
            <p className="m-0 text-sm text-fg-muted">{t('other-pages')}</p>
          ) : null}
          {shown.state === 'failed' ? (
            <div className="flex flex-col items-start gap-3">
              <Banner tone="critical">{t(`failed.${shown.reason}`)}</Banner>
              {shown.reason === 'other' || shown.reason === 'page' ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    if (failed) onRetry?.();
                    else if (subject !== null) void show(subject, chosen, language);
                  }}
                >
                  {t('retry')}
                </Button>
              ) : null}
            </div>
          ) : shown.state === 'ready' && !framesIn(shown.link.url, frameOrigin) ? (
            <Banner tone="info">{t('no-frame')}</Banner>
          ) : (
            <Screen
              device={device}
              url={shown.state === 'ready' ? shown.link.url : null}
              title={t('frame')}
              loading={t('loading')}
              onFailed={frameFailed}
            />
          )}
        </div>
      )}
    </PreviewModal>
  );
}

/** The site at its real size, scaled down to the room there is; a spinner until it has loaded. */
function Screen({
  device,
  url,
  title,
  loading,
  onFailed,
}: {
  readonly device: Device;
  readonly url: string | null;
  readonly title: string;
  readonly loading: string;
  readonly onFailed: () => void;
}) {
  const [room, roomWidth] = useWidth();
  const [roomHeight, setRoomHeight] = useState(() => heightFor(window.innerHeight));
  const [loaded, setLoaded] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setRoomHeight(heightFor(window.innerHeight));
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, []);
  const waiting = url === null || loaded !== url;
  useEffect(() => {
    if (url === null || loaded === url) return;
    const timer = setTimeout(onFailed, FRAME_PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [url, loaded, onFailed]);
  const fit = fitFrame(device, roomWidth === 0 ? SCREEN[device].width : roomWidth, roomHeight);
  return (
    <div ref={room} className="min-w-0">
      <div
        // The frame is placed and scaled from the top left, whatever the panel's direction.
        dir="ltr"
        className="relative mx-auto overflow-hidden rounded-md border border-line bg-muted"
        style={{ width: fit.width * fit.scale, height: fit.height * fit.scale }}
      >
        {url === null ? null : (
          <iframe
            // A new link draws a new frame; a change of size keeps the frame (the link is spent).
            key={url}
            src={url}
            title={title}
            sandbox="allow-scripts allow-same-origin allow-popups"
            referrerPolicy="no-referrer"
            onLoad={() => setLoaded(url)}
            className="absolute top-0 start-0 block max-w-none origin-top-left border-0 bg-surface"
            style={{ width: fit.width, height: fit.height, transform: `scale(${fit.scale})` }}
          />
        )}
        {waiting ? (
          <p
            role="status"
            className="absolute inset-0 m-0 flex items-center justify-center gap-2 bg-muted text-sm text-fg-muted"
          >
            <Spinner />
            {loading}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The height left for the frame beside the window's title, controls and footer. */
const heightFor = (windowHeight: number): number =>
  Math.max(320, windowHeight - (window.innerWidth < 640 ? 380 : 330));

/** Preview from the list: the popup is read first (a row has no versions), then shown. */
export function SavedPopupPreview({
  popup,
  csrfToken,
  onClose,
}: {
  readonly popup: { readonly id: string; readonly internalName: string };
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const router = useRouter();
  const [subject, setSubject] = useState<PreviewSubject | null>(null);
  const [failed, setFailed] = useState(false);
  const read = useCallback(async () => {
    setFailed(false);
    const result = await callApi<PopupDetail>('GET', `${POPUPS_API_PATH}/${popup.id}`);
    if (!result.ok && result.failure.status === 401) {
      router.replace('/session-ended');
      return;
    }
    const found = result.ok ? savedSubject(result.body) : null;
    if (found === null) setFailed(true);
    else setSubject(found);
  }, [popup.id, router]);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void read();
  }, [read]);
  return (
    <PopupPreviewWindow
      name={popup.internalName}
      subject={subject}
      failed={failed}
      csrfToken={csrfToken}
      onClose={onClose}
      onRetry={() => void read()}
    />
  );
}
