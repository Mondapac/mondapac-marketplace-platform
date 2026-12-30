'use client';

import {
  Banner,
  Button,
  Dialog,
  downloadReport,
  flashToast,
  ReportDownloadError,
  Select,
  SwitchRow,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { languageLabel } from '../../shared/intl.ts';
import { callApi } from '../../api/client.ts';
import { placeOf, TRANSLATION_KINDS, type TranslationLanguage } from '../types.ts';
import {
  FILE_EXPORT_PATH,
  FILE_PARTS_PATH,
  fileQuery,
  filesFor,
  textsIn,
  type FileParts,
} from './file-model.ts';

/**
 * Makes the translator's file of one part: where the texts are shown, then all of its areas or one.
 * A part above the row limit of a file is offered as several files, downloaded one by one.
 */
export function DownloadFileDialog({
  language,
  onClose,
}: {
  readonly language: TranslationLanguage;
  readonly onClose: () => void;
}) {
  const t = useTranslations('translations.file.dialog');
  const locale = useLocale();
  const kinds = useTranslations('translations.list.filter.kind');
  const [parts, setParts] = useState<FileParts | 'failed' | null>(null);
  const [kind, setKind] = useState('');
  const [area, setArea] = useState('');
  /** Only the texts a specialist translator still has to read. The API counts them, so no numbers here. */
  const [flagged, setFlagged] = useState(false);
  const [part, setPart] = useState(1);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<'denied' | 'unavailable' | null>(null);
  /** The file just downloaded, while the dialog waits for the next one of the same part. */
  const [fetched, setFetched] = useState(0);
  const cancel = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    const result = await callApi<FileParts>('GET', FILE_PARTS_PATH);
    if (!result.ok && result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setParts(result.ok ? result.body : 'failed');
    if (result.ok) {
      const held = new Set(result.body.parts.map((each) => each.kind));
      setKind(TRANSLATION_KINDS.find((each) => held.has(each)) ?? '');
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const ready = parts !== null && parts !== 'failed' ? parts : null;
  const texts = ready === null ? 0 : textsIn(ready.parts, kind, area);
  // The flagged texts are counted for the whole language: at most that many are in the part.
  const inFiles = flagged ? Math.min(texts, language.humanReview) : texts;
  const files = ready === null ? 1 : filesFor(inFiles, ready.maxRows);

  async function download() {
    if (pending) return;
    setPending(true);
    setFetched(0);
    setError(null);
    try {
      await downloadReport({
        path: FILE_EXPORT_PATH,
        query: fileQuery({ language: language.code, kind, area, part, humanReview: flagged }),
        format: 'xlsx',
        fallbackName: `translations-${language.code}`,
        zone: null,
      });
      // With more files to fetch the dialog stays open on the next one and says so itself: a toast
      // would sit behind it.
      if (part < files) {
        setFetched(part);
        setPart(part + 1);
      } else {
        flashToast('success', t('done'));
        onClose();
      }
    } catch (failure) {
      setError(
        failure instanceof ReportDownloadError && failure.reason === 'denied'
          ? 'denied'
          : 'unavailable',
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      title={t('title', { language: languageLabel(language, locale) })}
      onClose={pending ? () => undefined : onClose}
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={onClose} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button onClick={() => void download()} loading={pending} disabled={texts === 0}>
            {t('confirm')}
          </Button>
        </>
      }
    >
      <p>{t('body', { language: languageLabel(language, locale) })}</p>
      {parts === null ? (
        <p className="mt-4 text-sm text-fg-muted" role="status">
          {t('loading')}
        </p>
      ) : ready === null ? (
        <div className="mt-4">
          <Banner tone="critical">
            {t('load-failed')}{' '}
            <button
              type="button"
              className="font-medium underline"
              onClick={() => {
                setParts(null);
                void load();
              }}
            >
              {t('retry')}
            </button>
          </Banner>
        </div>
      ) : texts === 0 ? (
        <p className="mt-4">{t('nothing')}</p>
      ) : (
        <div className="mt-4 flex flex-col gap-4">
          <Select
            label={t('where')}
            value={kind}
            disabled={pending}
            options={TRANSLATION_KINDS.filter((each) => textsIn(ready.parts, each, '') > 0).map(
              (each) => ({ value: each, label: kinds(each) }),
            )}
            onChange={(event) => {
              setKind(event.target.value);
              setArea('');
              setPart(1);
              setFetched(0);
            }}
          />
          <Select
            label={t('area')}
            value={area}
            disabled={pending}
            options={[
              {
                value: '',
                label: t('all-areas', { count: textsIn(ready.parts, kind, '') }),
              },
              ...ready.parts.flatMap((each) =>
                each.kind === kind && each.area !== null
                  ? [
                      {
                        value: each.area,
                        label: t('one-area', {
                          area: placeOf(each.area).area,
                          count: each.texts,
                        }),
                      },
                    ]
                  : [],
              ),
            ]}
            onChange={(event) => {
              setArea(event.target.value);
              setPart(1);
              setFetched(0);
            }}
          />
          <SwitchRow
            label={t('flagged')}
            help={t('flagged-help')}
            checked={flagged}
            disabled={pending}
            onCheckedChange={(next) => {
              setFlagged(next);
              setPart(1);
              setFetched(0);
            }}
          />
          {files > 1 ? (
            <Select
              label={t('file')}
              help={t('file-help', { max: ready.maxRows, count: files })}
              value={String(part)}
              disabled={pending}
              options={Array.from({ length: files }, (_, index) => ({
                value: String(index + 1),
                label: t('file-n', { n: index + 1, count: files }),
              }))}
              onChange={(event) => {
                setPart(Number(event.target.value));
                setFetched(0);
              }}
            />
          ) : null}
        </div>
      )}
      <p className="mt-4 text-sm text-fg-muted empty:hidden" role="status">
        {fetched === 0 ? '' : t('next', { n: fetched, next: part })}
      </p>
      {error === null ? null : (
        <div className="mt-4">
          <Banner tone="critical">{t(`error.${error}`)}</Banner>
        </div>
      )}
    </Dialog>
  );
}
