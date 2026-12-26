'use client';

import { Button, Dialog, IconChoiceGrid, LoadError, Spinner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { instantInZone } from '../shared/format.ts';
import { READY_PICTURES, isReadyPicture, readyPictureUrl } from './sliders/ready-pictures.ts';

/** `GET storefront/admin/slide-images` (key `storefront.slide.read`; query: `before`, `shape`). */
export const SLIDE_IMAGES_API_PATH = 'storefront/admin/slide-images';

/** Only the pictures uploaded as a whole popup, with a tall one for phones, or as a wide one alone. */
export type LibraryShape = 'popup' | 'mobile' | 'wide';

interface LibraryItem {
  readonly imageId: string;
  readonly createdAt: string;
}
interface LibraryPage {
  readonly items: readonly LibraryItem[];
  readonly nextBefore: string | null;
}

/** The uploaded pictures, newest first, read a page at a time; nothing is read without `active`. */
function useLibrary(active: boolean, shape: LibraryShape | undefined) {
  const [state, setState] = useState<{
    readonly kind: 'loading' | 'failed' | 'ready';
    readonly items: readonly LibraryItem[];
    /** Where the next page starts; null: at the newest, or (when ready) there are no more. */
    readonly next: string | null;
  }>({ kind: 'loading', items: [], next: null });
  const live = useRef(true);
  const load = useCallback(
    async (before: string | null) => {
      setState((now) => ({ ...now, kind: 'loading' }));
      const query = new URLSearchParams({
        ...(before === null ? {} : { before }),
        ...(shape === undefined ? {} : { shape }),
      }).toString();
      const read = await callApi<LibraryPage>(
        'GET',
        query === '' ? SLIDE_IMAGES_API_PATH : `${SLIDE_IMAGES_API_PATH}?${query}`,
      );
      if (!live.current) return;
      if (!read.ok && read.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setState((now) =>
        read.ok
          ? {
              kind: 'ready',
              items: before === null ? read.body.items : [...now.items, ...read.body.items],
              next: read.body.nextBefore,
            }
          : { ...now, kind: 'failed' },
      );
    },
    [shape],
  );
  useEffect(() => {
    live.current = true;
    if (active) void load(null);
    return () => {
      live.current = false;
    };
  }, [active, load]);
  return { ...state, more: () => void load(state.next) };
}

/**
 * Choose a picture that is already there: an uploaded one of the Market's slide image library, or
 * one of the ready-made ones. Both groups are one choice. With a `shape` only the uploads that have
 * it are offered, shown whole.
 */
export function PictureLibraryDialog({
  title,
  value,
  shape,
  browse,
  zone,
  pictureUrl,
  onChoose,
  onClose,
}: {
  readonly title: string;
  /** The picture chosen now, or empty. */
  readonly value: string;
  readonly shape?: LibraryShape;
  /** The admin may list the uploaded pictures (`storefront.slide.read`). */
  readonly browse: boolean;
  /** The IANA zone the upload times are shown in. */
  readonly zone: string;
  readonly pictureUrl: (ref: string) => string;
  readonly onChoose: (ref: string) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.picture-library');
  const names = useTranslations('content.slides.editor.image-key');
  const locale = useLocale();
  const library = useLibrary(browse, shape);
  const [chosen, setChosen] = useState(value);
  return (
    <Dialog
      open
      size="form"
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="button" disabled={chosen === ''} onClick={() => onChoose(chosen)}>
            {t('use')}
          </Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-5">
        {!browse ? (
          <p className="m-0 text-sm text-fg-muted">
            {t(shape === undefined ? 'no-browse' : 'no-browse-shape')}
          </p>
        ) : (
          <div className="flex min-w-0 flex-col items-start gap-3">
            {library.items.length === 0 ? null : (
              <div className="w-full min-w-0">
                <IconChoiceGrid
                  wide
                  legend={t('uploaded')}
                  name="library-picture"
                  value={chosen}
                  options={library.items.map(({ imageId, createdAt }) => ({
                    value: imageId,
                    label: instantInZone(createdAt, locale, zone),
                    glyph: (
                      <img
                        src={pictureUrl(imageId)}
                        alt=""
                        loading="lazy"
                        className={`size-full ${shape === undefined ? 'object-cover' : 'object-contain'}`}
                      />
                    ),
                  }))}
                  onChange={setChosen}
                />
              </div>
            )}
            {library.kind === 'ready' && library.items.length === 0 ? (
              <p className="m-0 text-sm text-fg-muted">
                {t(shape === undefined ? 'empty' : 'empty-shape')}
              </p>
            ) : null}
            {library.kind === 'failed' ? (
              <LoadError
                className="w-full"
                message={t('failed')}
                retryLabel={t('retry')}
                onRetry={library.more}
              />
            ) : null}
            {library.kind === 'loading' ? (
              <p role="status" className="m-0 flex items-center gap-2 text-sm text-fg-muted">
                <Spinner />
                {t('loading')}
              </p>
            ) : null}
            {library.kind === 'ready' && library.next !== null ? (
              <Button type="button" variant="secondary" onClick={library.more}>
                {t('more')}
              </Button>
            ) : null}
          </div>
        )}
        {shape !== undefined ? null : (
          <IconChoiceGrid
            large
            legend={t('ready')}
            name="library-picture"
            value={isReadyPicture(chosen) ? chosen : ''}
            options={READY_PICTURES.map((key) => ({
              value: key,
              label: names(key),
              glyph: <img src={readyPictureUrl(key)} alt="" className="size-14 object-contain" />,
            }))}
            onChange={setChosen}
          />
        )}
      </div>
    </Dialog>
  );
}
