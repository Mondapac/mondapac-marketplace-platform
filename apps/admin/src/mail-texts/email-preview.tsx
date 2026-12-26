'use client';

import {
  Banner,
  Button,
  Card,
  PreviewModal,
  SegmentedControl,
  Select,
  Spinner,
  useWidth,
  type PreviewDevice,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { languageName } from '../shared/intl.ts';
import {
  frameDocument,
  tidyText,
  type EditedText,
  type EmailPreview,
  type EmailText,
} from './text-types.ts';
import { EMAILS_PATH } from './types.ts';

/** How long the words rest before they are shown again. */
export const PREVIEW_DELAY_MS = 700;

/** The width an email is drawn at; its layout changes below 620 px. */
const FRAME_WIDTH: Readonly<Record<PreviewDevice, number>> = { desktop: 680, mobile: 390 };

export interface EmailPreviewState {
  /** The last answer; it stays in place while the next one is read, and when that fails. */
  readonly answer: EmailPreview | null;
  readonly status: 'loading' | 'ready' | 'failed';
  /** The language the last answer was asked for. */
  readonly answeredFor: string | null;
  /** Null: the default language of the Market. */
  readonly language: string | null;
  readonly setLanguage: (language: string) => void;
  readonly retry: () => void;
}

/**
 * The email as its reader would get it, laid out by the API with made-up details: the words on the screen
 * (`text`), or what is stored. The same answer says what is wrong with the words.
 */
export function useEmailPreview({
  email: { mail, state, editability },
  source,
  text,
  csrfToken,
}: {
  readonly email: Pick<EmailText, 'mail' | 'state' | 'editability'>;
  readonly source: 'written' | 'saved' | 'in-force';
  /** Null unless the source is `written`. */
  readonly text: EditedText | null;
  readonly csrfToken: string;
}): EmailPreviewState {
  const [answered, setAnswered] = useState<{
    readonly answer: EmailPreview | null;
    readonly language: string | null;
  }>({ answer: null, language: null });
  const [status, setStatus] = useState<EmailPreviewState['status']>('loading');
  const [language, setLanguage] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const words = JSON.stringify(text === null ? null : tidyText(text));
  const shown = useRef<string | null>(null);

  useEffect(() => {
    if (editability === 'not-yet') return undefined;
    const stop = new AbortController();
    // Only typing waits: another language, another try and the first look are asked for at once.
    const wait = shown.current === null || shown.current === words ? 0 : PREVIEW_DELAY_MS;
    const timer = setTimeout(() => {
      shown.current = words;
      setStatus('loading');
      void callApi<EmailPreview>(
        'POST',
        `${EMAILS_PATH}/${mail}/preview`,
        { state, source, text: JSON.parse(words) as EditedText | null, language },
        csrfToken,
        stop.signal,
      ).then((result) => {
        if (stop.signal.aborted) return;
        if (result.ok) {
          setAnswered({ answer: result.body, language });
          setStatus('ready');
        } else if (result.failure.status === 401) window.location.assign('/session-ended');
        else setStatus('failed');
      });
    }, wait);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [mail, state, editability, source, words, language, csrfToken, attempt]);

  return {
    answer: answered.answer,
    answeredFor: answered.language,
    status,
    language,
    setLanguage,
    retry: () => setAttempt((value) => value + 1),
  };
}

type Look = 'light' | 'dark';
type Format = 'email' | 'plain';

/** The preview, and with it the checks of the words, did not come. */
export function PreviewFailed({ onRetry }: { readonly onRetry: () => void }) {
  const t = useTranslations('emails.preview');
  return (
    <div role="status">
      <Banner tone="critical">
        <div className="flex flex-wrap items-center gap-3">
          <span>{t('failed')}</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            {t('retry')}
          </Button>
        </div>
      </Banner>
    </div>
  );
}

/** What stands in the inbox, and the email under it, scaled down to the room there is. */
function Stage({
  preview: { answer, status, retry },
  device,
  look,
  format,
  height,
}: {
  readonly preview: EmailPreviewState;
  readonly device: PreviewDevice;
  readonly look: Look;
  readonly format: Format;
  /** A CSS height of the email's box; a longer email scrolls in it. */
  readonly height: string;
}) {
  const t = useTranslations('emails.preview');
  const [box, roomWidth, roomHeight] = useWidth();
  const width = FRAME_WIDTH[device];
  const scale = roomWidth === 0 ? 1 : Math.min(1, roomWidth / width);
  const plain = answer !== null && (format === 'plain' || answer.html === null);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {status === 'failed' ? <PreviewFailed onRetry={retry} /> : null}
      {/* The colours of the browser's own light and dark page, whatever the panel's theme is: emails are
          light only, so dark shows how one stands in a dark mail app. */}
      <div
        className="overflow-hidden rounded-md border border-line"
        hidden={answer === null && status === 'failed'}
        style={{ colorScheme: look, background: 'Canvas', color: 'CanvasText' }}
        aria-busy={status === 'loading'}
      >
        {answer === null ? (
          <div className="flex items-center justify-center gap-2 p-6" style={{ height }}>
            <Spinner />
            <span>{t('loading')}</span>
          </div>
        ) : (
          <>
            <dl className="m-0 flex flex-col gap-0.5 border-b border-line px-4 py-3 text-sm wrap-anywhere">
              <dt className="sr-only">{t('sender')}</dt>
              <dd className="m-0">
                <bdi>{answer.senderName}</bdi>
              </dd>
              <dt className="sr-only">{t('subject')}</dt>
              <dd className="m-0 text-base font-semibold">
                <bdi>{answer.subject}</bdi>
              </dd>
              <dt className="sr-only">{t('preview-line')}</dt>
              <dd className="m-0 line-clamp-2 opacity-75">
                <bdi>{answer.previewLine}</bdi>
              </dd>
            </dl>
            <div className="p-3">
              <div
                ref={box}
                className={`mx-auto min-w-0 ${plain ? 'overflow-y-auto' : 'overflow-hidden'}`}
                style={{ height, maxWidth: plain ? undefined : width }}
                {...(plain ? { tabIndex: 0, role: 'region', 'aria-label': t('plain') } : {})}
              >
                {plain ? (
                  <pre
                    dir="auto"
                    className="m-0 font-mono text-sm whitespace-pre-wrap wrap-anywhere"
                  >
                    {answer.text}
                  </pre>
                ) : (
                  <iframe
                    // No permission at all: no script, no form, no window, no reach into the panel.
                    sandbox=""
                    title={t('frame')}
                    srcDoc={frameDocument(answer.html ?? '')}
                    className="block origin-top-left border-0"
                    style={{
                      width,
                      height: roomHeight === 0 ? '100%' : Math.ceil(roomHeight / scale),
                      transform: scale === 1 ? undefined : `scale(${scale})`,
                    }}
                  />
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** The choices that the pane and the window share, and what the chosen language means. */
function useControls(preview: EmailPreviewState, canTranslate: boolean) {
  const t = useTranslations('emails.preview');
  const locale = useLocale();
  const [look, setLook] = useState<Look>('light');
  const [format, setFormat] = useState<Format>('email');
  const { answer, language, setLanguage } = preview;
  const languages = answer?.languages ?? [];
  const asked = language ?? languages[0] ?? null;
  // Of the answer that is shown: the note stays while the next one is read.
  const shownFor = preview.answeredFor ?? languages[0] ?? null;
  const isOther = answer !== null && shownFor !== null && shownFor !== answer.language;
  const controls = (
    <>
      <SegmentedControl
        label={t('format')}
        value={format}
        options={[
          { value: 'email', label: t('format-email') },
          { value: 'plain', label: t('plain') },
        ]}
        onChange={(value) => setFormat(value as Format)}
      />
      <SegmentedControl
        label={t('look')}
        value={look}
        options={[
          { value: 'light', label: t('light') },
          { value: 'dark', label: t('dark') },
        ]}
        onChange={(value) => setLook(value as Look)}
      />
      {languages.length > 1 ? (
        <Select
          label={t('language')}
          hideLabel
          value={asked ?? ''}
          options={languages.map((code) => ({ value: code, label: languageName(code, locale) }))}
          onChange={(event) => setLanguage(event.target.value)}
        />
      ) : null}
    </>
  );
  const note: ReactNode = isOther ? (
    <Banner tone="info">
      {t('not-translated', {
        asked: languageName(shownFor, locale),
        shown: languageName(answer.language, locale),
      })}
      {canTranslate ? (
        <>
          {' '}
          <a
            className="font-medium underline"
            href={`/content/translations?language=${encodeURIComponent(shownFor)}`}
          >
            {t('open-translations')}
          </a>
        </>
      ) : null}
    </Banner>
  ) : null;
  return { controls, note, look, format };
}

export interface EmailPreviewProps {
  readonly preview: EmailPreviewState;
  /** The caller may see the page of the translations. */
  readonly canTranslate: boolean;
  /** Whose words are shown, in one line. */
  readonly state: string;
}

/** The preview beside the fields. */
export function EmailPreviewPane({ preview, canTranslate, state }: EmailPreviewProps) {
  const t = useTranslations('emails.preview');
  const [device, setDevice] = useState<PreviewDevice>('desktop');
  const { controls, note, look, format } = useControls(preview, canTranslate);
  return (
    <Card title={t('title')}>
      <p className="-mt-3 mb-0 text-sm text-fg-muted">{state}</p>
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl
          label={t('device')}
          value={device}
          options={[
            { value: 'desktop', label: t('desktop') },
            { value: 'mobile', label: t('mobile') },
          ]}
          onChange={(value) => setDevice(value as PreviewDevice)}
        />
        {controls}
      </div>
      {note}
      <Stage
        preview={preview}
        device={device}
        look={look}
        format={format}
        height="clamp(20rem, 100dvh - 26rem, 48rem)"
      />
    </Card>
  );
}

/** The same in a window, where there is no room for it beside the fields. */
export function EmailPreviewWindow({
  name,
  open,
  onClose,
  preview,
  canTranslate,
  state,
}: EmailPreviewProps & {
  readonly name: string;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const t = useTranslations('emails.preview');
  const { controls, note, look, format } = useControls(preview, canTranslate);
  return (
    <PreviewModal<PreviewDevice>
      open={open}
      onClose={onClose}
      title={name}
      state={state}
      layout="sheet"
      startOn="mobile"
      toolbar={controls}
      labels={{
        desktop: t('desktop'),
        mobile: t('mobile'),
        device: t('device'),
        close: t('close'),
      }}
    >
      {(device) => (
        <div className="flex flex-col gap-3">
          {note}
          <Stage
            preview={preview}
            device={device}
            look={look}
            format={format}
            height="clamp(18rem, 100dvh - 27rem, 48rem)"
          />
        </div>
      )}
    </PreviewModal>
  );
}
