'use client';

import { Banner, Button, FileButton, Icon } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { numberFormat } from '../../shared/intl.ts';
import { IMPORT_BASE } from './import-types.ts';
import { ImportSection, ImportTiles, Meter } from './import-parts.tsx';
import {
  MAX_PICKED_PHOTOS,
  PHOTO_ACCEPT,
  pickPhotos,
  runPhotoQueue,
  type PhotoItem,
  type PhotoOutcome,
  type PhotoResult,
  type PhotoStop,
  type PickedPhotos,
} from './photo-queue.ts';
import { PHOTO_ZIP_LIMITS, unzipPhotos, ZIP_ACCEPT } from './photo-zip.ts';
import { ZipCancelled, ZipError } from './zip-reader.ts';

// The photo step of a checked import (catalog design 14a, photo studio phase 3h). When the file's
// rows list photo names, the admin adds the pictures before the confirm: files, a folder or one ZIP
// (opened here in the browser, never sent). The page sends each picture as its own request, one at
// a time. The server matches the file name to the rows' Image files cell; the page never says which
// product a picture belongs to. Names with no picture are shown, and those products are imported
// without them.

const PROBLEM_LIST_MAX = 50;
const MISSING_LIST_MAX = 20;
const MIB = 1024 * 1024;
const NO_COUNTS: Readonly<Record<PhotoOutcome, number>> = {
  added: 0,
  'not-named': 0,
  refused: 0,
};

interface PhotoNames {
  readonly names: readonly { readonly name: string; readonly staged: boolean }[];
  readonly stagedCount: number;
  readonly stagedBytes: number;
  readonly maxPhotos: number;
  readonly maxBytes: number;
  readonly open: boolean;
}

type Phase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'sending' }
  | { readonly kind: 'paused'; readonly stop: PhotoStop }
  | { readonly kind: 'done' };

/** Folder picking is not in React's input types; the attribute is set as the browser reads it. */
const FOLDER_ATTRIBUTES = { webkitdirectory: '' } as Record<string, string>;

export function PhotoStep({
  importId,
  csrfToken,
  onBusyChange,
}: {
  readonly importId: string;
  readonly csrfToken: string;
  /** Told when pictures are being sent or a ZIP is being opened, so the page holds the Import button. */
  readonly onBusyChange?: (busy: boolean) => void;
}) {
  const t = useTranslations('catalog.import.photos');
  const locale = useLocale();
  const number = (value: number) => numberFormat(locale, {}).format(value);
  const [names, setNames] = useState<PhotoNames | null>(null);
  const [picked, setPicked] = useState<PickedPhotos | null>(null);
  const [queue, setQueue] = useState<readonly PhotoItem[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [counts, setCounts] = useState<Readonly<Record<PhotoOutcome, number>>>(NO_COUNTS);
  const [problems, setProblems] = useState<readonly PhotoResult[]>([]);
  const [unzipping, setUnzipping] = useState(false);
  const [zipError, setZipError] = useState<ZipError | null>(null);
  const [zipLeft, setZipLeft] = useState({ notImage: 0, tooBig: 0 });
  const cancelled = useRef(false);
  const unzipAbort = useRef<AbortController | null>(null);
  const cancelUnzip = useRef<HTMLButtonElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const read = await callApi<PhotoNames>('GET', `${IMPORT_BASE}/${importId}/photos`);
    if (read.ok) setNames(read.body);
  }, [importId]);
  useEffect(() => {
    void load();
  }, [load]);

  const total = picked?.items.length ?? 0;
  const done = Object.values(counts).reduce((sum, value) => sum + value, 0);
  const sending = phase.kind === 'sending';
  const busy = sending || unzipping;
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  // The picker is disabled while a ZIP opens, so focus moves to Cancel, the control that matters then.
  useEffect(() => {
    if (unzipping) cancelUnzip.current?.focus();
  }, [unzipping]);

  // A file that lists no photo names has nothing to add: the step does not show.
  if (names === null || names.names.length === 0) return null;

  const asked = new Set(names.names.map((entry) => entry.name));
  const missing = names.names.filter((entry) => !entry.staged);

  const take = (files: readonly File[], left = { notImage: 0, tooBig: 0 }) => {
    const next = pickPhotos(files, asked);
    setPicked(next);
    setZipLeft(left);
    setQueue(next.items);
    setCounts(NO_COUNTS);
    setProblems([]);
    setPhase({ kind: 'idle' });
  };

  const onPick = (files: FileList | null) => {
    if (files === null || files.length === 0 || busy) return;
    setZipError(null);
    take(Array.from(files));
  };

  // A ZIP is opened here and its pictures go the same way as files picked one by one.
  const onPickZip = async (zip: File | undefined) => {
    if (zip === undefined || busy) return;
    setZipError(null);
    const abort = new AbortController();
    unzipAbort.current = abort;
    setUnzipping(true);
    try {
      const read = await unzipPhotos(zip, { signal: abort.signal });
      take(read.files, { notImage: read.notImage, tooBig: read.tooBig });
    } catch (error) {
      // Cancel is the admin's choice, not a fault: the earlier picking stays as it was.
      if (!(error instanceof ZipCancelled)) {
        setZipError(error instanceof ZipError ? error : new ZipError('broken'));
      }
    } finally {
      unzipAbort.current = null;
      setUnzipping(false);
    }
  };

  const record = (result: PhotoResult) => {
    setCounts((previous) => ({ ...previous, [result.outcome]: previous[result.outcome] + 1 }));
    if (result.outcome !== 'added') {
      setProblems((previous) =>
        previous.length >= PROBLEM_LIST_MAX ? previous : [...previous, result],
      );
    }
  };

  const run = async (items: readonly PhotoItem[]) => {
    cancelled.current = false;
    setPhase({ kind: 'sending' });
    const end = await runPhotoQueue(items, {
      importId,
      csrfToken,
      onResult: record,
      cancelled: () => cancelled.current,
    });
    setQueue(end.remaining);
    await load();
    if (end.stop === null) {
      setPhase(end.remaining.length === 0 ? { kind: 'done' } : { kind: 'idle' });
      return;
    }
    setPhase({ kind: 'paused', stop: end.stop });
  };

  // An unreachable server leaves the rest to try again; a closed step, a full import or a change of
  // access does not.
  const goesOn = phase.kind === 'paused' && queue.length > 0 && phase.stop.kind === 'unavailable';
  const left =
    (picked?.notPhotos ?? 0) +
    zipLeft.notImage +
    (picked?.sameName ?? 0) +
    (picked?.overLimit ?? 0) +
    zipLeft.tooBig;

  return (
    <ImportSection title={t('title')} sub={t('sub')}>
      <ul className="flex flex-col gap-1 text-sm text-fg-secondary">
        <li>{t('rule-names')}</li>
        <li>
          {t('rule-limits', { max: number(names.maxPhotos), size: number(names.maxBytes / MIB) })}
        </li>
        <li>{t('rule-zip')}</li>
      </ul>

      <p role="status" className="text-sm font-semibold text-fg">
        {t('have', { staged: number(names.stagedCount), total: number(names.names.length) })}
      </p>
      {missing.length === 0 ? (
        <Banner tone="success" title={t('all-title')}>
          <p>{t('all-body')}</p>
        </Banner>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-fg-secondary">
            {t('missing-lead', { count: missing.length })}
          </p>
          <ul
            aria-label={t('missing-label')}
            className="flex flex-wrap gap-2 text-sm text-fg-secondary"
          >
            {missing.slice(0, MISSING_LIST_MAX).map((entry) => (
              <li
                key={entry.name}
                className="min-w-0 break-all rounded-md border border-line bg-muted px-2 py-1"
              >
                <bdi>{entry.name}</bdi>
              </li>
            ))}
          </ul>
          {missing.length > MISSING_LIST_MAX ? (
            <p className="text-xs text-fg-muted">
              {t('missing-more', { count: missing.length - MISSING_LIST_MAX })}
            </p>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <FileButton accept={PHOTO_ACCEPT} multiple onFiles={onPick} disabled={busy}>
          {t('choose-photos')}
        </FileButton>
        <FileButton
          accept={PHOTO_ACCEPT}
          multiple
          {...FOLDER_ATTRIBUTES}
          onFiles={onPick}
          disabled={busy}
        >
          {t('choose-folder')}
        </FileButton>
        <FileButton
          accept={ZIP_ACCEPT}
          inputRef={zipInput}
          onFiles={(files) => {
            // Take the file before the input is cleared: the list is live.
            const zip = files?.[0];
            void onPickZip(zip);
            // Clear the choice so the same file can be chosen again after it was fixed.
            if (zipInput.current !== null) zipInput.current.value = '';
          }}
          disabled={busy}
        >
          {t('choose-zip')}
        </FileButton>
      </div>

      {/* Always in the page, so a screen reader hears the text when it appears. */}
      <p role="status" className={unzipping ? 'text-sm text-fg-secondary' : 'sr-only'}>
        {unzipping ? t('zip.opening') : ''}
      </p>
      {unzipping ? (
        <div>
          <Button ref={cancelUnzip} variant="secondary" onClick={() => unzipAbort.current?.abort()}>
            {t('zip.cancel')}
          </Button>
        </div>
      ) : null}
      {zipError === null ? null : (
        <Banner tone="critical" title={t('zip.error-title')}>
          <p>
            {t(`zip.errors.${zipError.code}`, {
              name: zipError.entry ?? '',
              maxZip: number(PHOTO_ZIP_LIMITS.maxZipBytes / MIB),
              maxEntries: number(PHOTO_ZIP_LIMITS.maxEntries),
              maxPhoto: number(PHOTO_ZIP_LIMITS.maxEntryBytes / MIB),
            })}
          </p>
        </Banner>
      )}

      {picked === null ? null : (
        <div className="flex flex-col gap-3">
          <p role="status" className="text-sm text-fg">
            {t('picked', { count: total })}
          </p>
          {left + picked.notAsked === 0 ? null : (
            <p className="text-sm text-fg-muted">
              {t('left-out', {
                notPhotos: picked.notPhotos + zipLeft.notImage,
                notAsked: picked.notAsked,
                tooBig: zipLeft.tooBig,
                maxPhoto: number(PHOTO_ZIP_LIMITS.maxEntryBytes / MIB),
                sameName: picked.sameName,
                overLimit: picked.overLimit,
                max: MAX_PICKED_PHOTOS,
              })}
            </p>
          )}
        </div>
      )}

      {phase.kind === 'paused' ? <PausedBanner stop={phase.stop} /> : null}

      {busy || done > 0 ? (
        <div className="flex flex-col gap-2">
          <Meter label={t('meter')} value={total === 0 ? 0 : Math.round((done / total) * 100)} />
          <p role="status" className="text-sm font-semibold text-fg">
            {t('progress', { done: number(done), total: number(total) })}
          </p>
        </div>
      ) : null}

      {done > 0 ? (
        <ImportTiles
          tiles={[
            { label: t('tile.added'), value: number(counts.added), tone: 'success' },
            {
              label: t('tile.not-named'),
              value: number(counts['not-named']),
              ...(counts['not-named'] > 0 ? { tone: 'attention' as const } : {}),
            },
            {
              label: t('tile.refused'),
              value: number(counts.refused),
              ...(counts.refused > 0 ? { tone: 'critical' as const } : {}),
            },
          ]}
        />
      ) : null}

      {phase.kind === 'done' && counts.added > 0 ? (
        <Banner tone="success" title={t('done-title', { count: counts.added })}>
          <p>{t('done-body')}</p>
        </Banner>
      ) : null}

      {problems.length === 0 ? null : (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-fg">{t('problems.title')}</h3>
          <ul className="flex flex-col divide-y divide-line rounded-md border border-line">
            {problems.map((problem, index) => (
              <li
                key={`${problem.name}-${index}`}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-sm"
              >
                <Icon name="file" className="size-4 shrink-0 self-center text-fg-muted" />
                <span className="min-w-0 break-all font-medium text-fg">
                  <bdi>{problem.name}</bdi>
                </span>
                <span className="min-w-0 text-fg-secondary sm:ms-auto">
                  {t(`problems.${problem.outcome}`)}
                </span>
              </li>
            ))}
          </ul>
          {done - counts.added > problems.length ? (
            <p className="text-xs text-fg-muted">
              {t('problems.more', { count: done - counts.added - problems.length })}
            </p>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
        {sending ? (
          <Button
            variant="secondary"
            onClick={() => {
              cancelled.current = true;
            }}
          >
            {t('stop')}
          </Button>
        ) : null}
        {goesOn ? (
          <Button onClick={() => void run(queue)}>{t('continue', { count: queue.length })}</Button>
        ) : null}
        {phase.kind === 'idle' && queue.length > 0 ? (
          <Button onClick={() => void run(queue)}>
            {done > 0
              ? t('continue', { count: queue.length })
              : t('upload', { count: queue.length })}
          </Button>
        ) : null}
      </div>
    </ImportSection>
  );
}

function PausedBanner({ stop }: { readonly stop: PhotoStop }) {
  const t = useTranslations('catalog.import.photos.paused');
  return (
    <Banner
      tone={stop.kind === 'unavailable' ? 'attention' : 'critical'}
      title={t(`${stop.kind}-title`)}
    >
      <p>{t(`${stop.kind}-body`)}</p>
    </Banner>
  );
}
