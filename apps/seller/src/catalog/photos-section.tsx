'use client';

import { Badge, Banner, Button, Card, PhotoStudioControl, useConfirm } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';
import { callApi } from '../api/client.ts';
import { photoProblemOf } from './photo-errors.ts';
import { cameraSupported } from './camera.ts';
import { PhotoCaptureDialog } from './photo-capture-dialog.tsx';
import { PhotoEditDialog } from './photo-edit-dialog.tsx';
import type { PhotoEdit } from './photo-edit.ts';
import { preparePhoto } from './photo-prepare.ts';
import type { PhotoQuota, ProductPhoto } from './types.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';

/** The most photos a product's library holds (the API refuses more). */
export const MAX_PHOTOS = 8;

/** The URL of one size of a photo, through this panel's relay. */
export const photoUrl = (
  productId: string,
  imageId: string,
  size: 'thumb' | 'medium',
  version?: 'studio',
): string =>
  `/api/catalog/seller/products/${productId}/images/${imageId}/${size}` +
  (version === undefined ? '' : `?version=${version}`);

/** How often the panel asks again while a studio version is being made, and for how long. */
const STUDIO_POLL_MS = 5000;
const STUDIO_POLL_MAX_ROUNDS = 60;

/** The share of the month's background removals at which the section warns (design Q11). */
export const QUOTA_WARNING_SHARE = 0.8;

/** What the Photos section shows of the month's background removals (photo studio 2d). */
export function quotaLevelOf(quota: PhotoQuota | null): 'hidden' | 'ok' | 'warning' | 'reached' {
  if (
    quota === null ||
    !quota.available ||
    quota.cutoutMode === 'off' ||
    quota.cutoutsPerMonth <= 0
  ) {
    return 'hidden';
  }
  if (quota.used >= quota.cutoutsPerMonth) return 'reached';
  return quota.used >= quota.cutoutsPerMonth * QUOTA_WARNING_SHARE ? 'warning' : 'ok';
}

/** Whether a photo may be asked for background removal now (its studio set is ready or failed). */
export function canRemoveBackground(photo: ProductPhoto, level: ReturnType<typeof quotaLevelOf>) {
  const studio = photo.studio;
  return (
    (level === 'ok' || level === 'warning') &&
    studio !== undefined &&
    (studio.background ?? 'kept') === 'kept' &&
    (studio.state === 'studio' || studio.state === 'unavailable')
  );
}

/** The quality warnings the studio can raise (the API's `qualityFlags`). */
const FLAGS = ['small', 'blurry', 'dark', 'bright', 'cut-off', 'duplicate'] as const;

/**
 * The photos of a product: upload (shrunk in the browser first), make one the main photo, take
 * one off the product or delete it. `imageIds` is the draft's ordered list; the first is the main
 * photo. A photo in the library but not in the draft is shown as such and can be added back. The
 * parent saves the draft; this section only changes the list and tells the parent.
 */
export function PhotosSection({
  productId,
  csrfToken,
  library,
  quota: initialQuota = null,
  upgradeUrl = null,
  imageIds,
  onImageIds,
}: {
  readonly productId: string;
  readonly csrfToken: string;
  /** `null` when the photo list could not be read. */
  readonly library: readonly ProductPhoto[] | null;
  /** The seller's background removal this month; null when not read (no counter is shown). */
  readonly quota?: PhotoQuota | null;
  /** Where Upgrade plan leads; null shows the limit message without it. */
  readonly upgradeUrl?: string | null;
  readonly imageIds: readonly string[];
  readonly onImageIds: (ids: string[]) => void;
}) {
  const t = useTranslations();
  const confirm = useConfirm();
  const removal = useConfirmRemove();
  const format = usePanelFormat();
  const [quota, setQuota] = useState<PhotoQuota | null>(initialQuota);
  const [removing, setRemoving] = useState<string | null>(null);
  const quotaShown = initialQuota !== null;
  const [photos, setPhotos] = useState<readonly ProductPhoto[]>(library ?? []);
  const [uploading, setUploading] = useState(0);
  const [problems, setProblems] = useState<string[]>([]);
  // The photos just picked, shown one at a time in the edit dialog (photo studio 4a).
  const [picked, setPicked] = useState<readonly File[]>([]);
  const [pickedTotal, setPickedTotal] = useState(0);
  // The device camera (photo studio 4c): offered only where the browser can open one.
  const [cameraOffered, setCameraOffered] = useState(false);
  const [capturing, setCapturing] = useState(false);
  useEffect(() => setCameraOffered(cameraSupported()), []);
  const sending = useRef(Promise.resolve());
  const latestIds = useRef<readonly string[]>(imageIds);
  latestIds.current = imageIds;
  const [choosing, setChoosing] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const base = `catalog/seller/products/${productId}/images`;
  const waiting = photos.some(
    (photo) => photo.studio?.state === 'processing' || photo.studio?.background === 'requested',
  );

  // While a studio version is being made, ask again now and then; the studio part of each photo
  // is the only thing taken from the answer, so photos added meanwhile stay as they are.
  useEffect(() => {
    if (!waiting) return undefined;
    let rounds = 0;
    const timer = setInterval(() => {
      rounds += 1;
      if (rounds > STUDIO_POLL_MAX_ROUNDS) {
        clearInterval(timer);
        return;
      }
      void callApi<{ images: readonly ProductPhoto[] }>('GET', base).then((result) => {
        if (!result.ok) return;
        const fresh = new Map(result.body.images.map((photo) => [photo.imageId, photo.studio]));
        setPhotos((current) =>
          current.map((photo) => {
            const studio = fresh.get(photo.imageId);
            return studio === undefined ? photo : { ...photo, studio };
          }),
        );
      });
      // A photo counts when its background removal starts: read the month's count again.
      if (!quotaShown) return;
      void callApi<PhotoQuota>('GET', 'catalog/seller/photo-studio/quota').then((result) => {
        if (result.ok) setQuota(result.body);
      });
    }, STUDIO_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, base, quotaShown]);

  if (library === null) {
    return (
      <Card title={t('catalog.edit.photos.title')}>
        <p className="text-sm text-fg-muted">{t('catalog.edit.photos.unavailable')}</p>
      </Card>
    );
  }

  const fail = (key: string) => setProblems((current) => [...current, key]);
  // Photos still being sent count too, so a second pick cannot go over the limit.
  const room = MAX_PHOTOS - photos.length - uploading;

  /** The photos picked go to the edit dialog, one at a time; nothing is sent before then. */
  function pick(files: FileList | null) {
    if (files === null || files.length === 0) return;
    setProblems([]);
    const chosen = [...files].slice(0, Math.max(0, room));
    if (files.length > chosen.length) fail('limit');
    setPicked(chosen);
    setPickedTotal(chosen.length);
    if (input.current !== null) input.current.value = '';
  }

  /** Sends one edited photo; they go one after the other, so the draft's list stays in order. */
  function send(file: File, edit: PhotoEdit) {
    setUploading((count) => count + 1);
    sending.current = sending.current.then(async () => {
      const prepared = await preparePhoto(file, edit);
      if (prepared.kind === 'refused') {
        fail(prepared.reason);
      } else {
        const result = await callApi<ProductPhoto>(
          'POST',
          base,
          { data: prepared.data },
          csrfToken,
        );
        if (result.ok) {
          setPhotos((current) => [...current, result.body]);
          latestIds.current = [...latestIds.current, result.body.imageId];
          onImageIds([...latestIds.current]);
        } else if (result.failure.status === 401) {
          window.location.assign('/session-ended');
        } else {
          fail(photoProblemOf(result.failure));
        }
      }
      setUploading((count) => count - 1);
    });
  }

  async function choose(imageId: string, choice: 'studio' | 'original') {
    setChoosing(imageId);
    setProblems([]);
    const result = await callApi<{ choice: 'studio' | 'original' }>(
      'PUT',
      `${base}/${imageId}/studio-choice`,
      { choice },
      csrfToken,
    );
    setChoosing(null);
    if (result.ok) {
      setPhotos((current) =>
        current.map((photo) =>
          photo.imageId !== imageId || photo.studio === undefined
            ? photo
            : {
                ...photo,
                studio: {
                  ...photo.studio,
                  choice,
                  state: choice === 'studio' ? 'studio' : 'original-used',
                },
              },
        ),
      );
    } else if (result.failure.status === 401) {
      window.location.assign('/session-ended');
    } else {
      fail(photoProblemOf(result.failure));
    }
  }

  async function removeBackground(imageId: string) {
    setRemoving(imageId);
    setProblems([]);
    const result = await callApi<{ background: 'requested' }>(
      'POST',
      `${base}/${imageId}/remove-background`,
      undefined,
      csrfToken,
    );
    setRemoving(null);
    if (result.ok) {
      setPhotos((current) =>
        current.map((photo) =>
          photo.imageId !== imageId || photo.studio === undefined
            ? photo
            : { ...photo, studio: { ...photo.studio, background: 'requested' } },
        ),
      );
    } else if (result.failure.status === 401) {
      window.location.assign('/session-ended');
    } else {
      fail(photoProblemOf(result.failure));
    }
  }

  async function remove(imageId: string) {
    setProblems([]);
    const result = await callApi<{ deleted: true }>(
      'DELETE',
      `${base}/${imageId}`,
      undefined,
      csrfToken,
    );
    if (result.ok) {
      setPhotos((current) => current.filter((photo) => photo.imageId !== imageId));
      if (imageIds.includes(imageId)) onImageIds(imageIds.filter((id) => id !== imageId));
    } else if (result.failure.status === 401) {
      window.location.assign('/session-ended');
    } else {
      fail(photoProblemOf(result.failure));
    }
  }

  const inDraft = imageIds
    .map((id) => photos.find((photo) => photo.imageId === id))
    .filter((photo): photo is ProductPhoto => photo !== undefined);
  const outside = photos.filter((photo) => !imageIds.includes(photo.imageId));
  const tiles = [...inDraft, ...outside];
  const level = quotaLevelOf(quota);
  const resetsOn =
    quota === null
      ? ''
      : format
          .dateTime(new Date(`${quota.resetsOn}T00:00:00Z`), {
            dateStyle: 'medium',
            timeZone: 'UTC',
          })
          .replace(/ /g, '\u00a0');

  return (
    <Card title={t('catalog.edit.photos.title')}>
      {confirm.dialog}
      {removal.dialog}
      <p className="text-sm text-fg-muted">
        {t('catalog.edit.photos.help', { count: photos.length, max: MAX_PHOTOS })}
      </p>
      {level === 'hidden' || quota === null ? null : (
        <div className="flex flex-col gap-2">
          <p className="text-sm">
            <span className="font-medium">{t('catalog.edit.photos.background.title')}: </span>
            {t('catalog.edit.photos.background.left', {
              left: Math.max(0, quota.cutoutsPerMonth - quota.used),
              limit: quota.cutoutsPerMonth,
            })}
          </p>
          {level === 'reached' ? null : (
            <p className="text-sm text-fg-muted">
              {quota.cutoutMode === 'manual'
                ? t('catalog.edit.photos.background.manual')
                : t('catalog.edit.photos.background.automatic')}{' '}
              {t('catalog.edit.photos.background.counts', { date: resetsOn })}
            </p>
          )}
          {level === 'warning' ? (
            <Banner tone="attention">
              {t('catalog.edit.photos.background.warning', {
                left: Math.max(0, quota.cutoutsPerMonth - quota.used),
              })}
            </Banner>
          ) : null}
          {level === 'reached' ? (
            <Banner tone="attention" title={t('catalog.edit.photos.background.limit-title')}>
              <p>
                {quota.cutoutMode === 'manual'
                  ? t('catalog.edit.photos.background.limit-manual', { date: resetsOn })
                  : t('catalog.edit.photos.background.limit-automatic', { date: resetsOn })}
              </p>
              {upgradeUrl === null ? null : (
                <p className="mt-1">
                  <a
                    href={upgradeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    {t('catalog.edit.photos.background.upgrade')}
                    <span className="sr-only">
                      {' '}
                      {t('catalog.edit.photos.background.upgrade-new-tab')}
                    </span>
                  </a>
                </p>
              )}
            </Banner>
          ) : null}
        </div>
      )}
      {problems.length > 0 ? (
        <Banner tone="critical">
          <ul className="list-disc ps-5 text-sm">
            {[...new Set(problems)].map((key) => (
              <li key={key}>{t(`catalog.edit.photos.error.${key}`)}</li>
            ))}
          </ul>
        </Banner>
      ) : null}
      {tiles.length === 0 ? (
        <p className="rounded-md border border-dashed border-line p-4 text-sm text-fg-muted">
          {t('catalog.edit.photos.empty')}
        </p>
      ) : (
        <ul
          aria-label={t('catalog.edit.photos.title')}
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
        >
          {tiles.map((photo) => {
            const position = imageIds.indexOf(photo.imageId);
            const main = position === 0;
            return (
              <li
                key={photo.imageId}
                className="flex min-w-0 flex-col gap-2 rounded-lg border border-line p-2"
              >
                <img
                  src={photoUrl(
                    productId,
                    photo.imageId,
                    'medium',
                    photo.studio?.state === 'studio' ? 'studio' : undefined,
                  )}
                  alt={t('catalog.edit.photos.alt', {
                    n: position >= 0 ? position + 1 : tiles.indexOf(photo) + 1,
                  })}
                  width={photo.width}
                  height={photo.height}
                  loading="lazy"
                  className="aspect-square w-full rounded-md bg-muted object-contain"
                />
                {photo.studio === undefined ? null : (
                  <PhotoStudioControl
                    state={photo.studio.state}
                    choice={photo.studio.choice}
                    flags={photo.studio.flags.filter((flag) =>
                      (FLAGS as readonly string[]).includes(flag),
                    )}
                    originalSrc={photoUrl(productId, photo.imageId, 'thumb')}
                    studioSrc={photoUrl(productId, photo.imageId, 'thumb', 'studio')}
                    busy={choosing === photo.imageId}
                    readOnly={photo.studio.originalForced === true}
                    onChoose={(choice) => void choose(photo.imageId, choice)}
                    labels={{
                      processing: t('catalog.edit.photos.studio.processing'),
                      studio: t('catalog.edit.photos.studio.studio'),
                      originalUsed: t('catalog.edit.photos.studio.original-used'),
                      unavailable: t('catalog.edit.photos.studio.unavailable'),
                      group: t('catalog.edit.photos.studio.group'),
                      original: t('catalog.edit.photos.studio.original'),
                      studioVersion: t('catalog.edit.photos.studio.version'),
                      flags: Object.fromEntries(
                        FLAGS.map((flag) => [flag, t(`catalog.edit.photos.studio.flag.${flag}`)]),
                      ),
                    }}
                  />
                )}
                {photo.studio?.originalForced === true ? (
                  <p className="text-sm text-fg-muted">
                    {t('catalog.edit.photos.studio.original-forced')}
                  </p>
                ) : null}
                <div role="status" className="empty:hidden [&_span]:whitespace-normal">
                  {photo.studio?.background === 'requested' ? (
                    <Badge tone="info">{t('catalog.edit.photos.background.requested')}</Badge>
                  ) : null}
                  {photo.studio?.background === 'removed' && photo.studio.state === 'studio' ? (
                    <Badge tone="success">{t('catalog.edit.photos.background.removed')}</Badge>
                  ) : null}
                </div>
                {canRemoveBackground(photo, level) ? (
                  <div>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={removing !== null}
                      onClick={() => void removeBackground(photo.imageId)}
                    >
                      {t('catalog.edit.photos.background.remove')}
                    </Button>
                  </div>
                ) : null}
                <div>
                  {main ? (
                    <Badge tone="success">{t('catalog.edit.photos.main')}</Badge>
                  ) : position < 0 ? (
                    <Badge tone="attention">{t('catalog.edit.photos.not-in-product')}</Badge>
                  ) : (
                    <Badge tone="neutral">
                      {t('catalog.edit.photos.position', { n: position + 1 })}
                    </Badge>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {position > 0 ? (
                    <Button
                      variant="secondary"
                      onClick={() =>
                        onImageIds([
                          photo.imageId,
                          ...imageIds.filter((id) => id !== photo.imageId),
                        ])
                      }
                    >
                      {t('catalog.edit.photos.make-main')}
                    </Button>
                  ) : null}
                  {position >= 0 ? (
                    <Button
                      variant="secondary"
                      onClick={() =>
                        removal.ask({
                          what: { thing: 'photo' },
                          effect: 'save',
                          onConfirm: () =>
                            onImageIds(imageIds.filter((id) => id !== photo.imageId)),
                        })
                      }
                    >
                      {t('catalog.edit.photos.take-off')}
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      disabled={imageIds.length >= MAX_PHOTOS}
                      onClick={() => onImageIds([...imageIds, photo.imageId])}
                    >
                      {t('catalog.edit.photos.add-back')}
                    </Button>
                  )}
                  <Button
                    variant="destructive"
                    onClick={() =>
                      confirm.ask({
                        title: t('catalog.edit.photos.delete-title'),
                        body: t('catalog.edit.photos.delete-body'),
                        confirmLabel: t('catalog.edit.photos.delete-yes'),
                        cancelLabel: t('catalog.edit.photos.cancel'),
                        onConfirm: () => void remove(photo.imageId),
                      })
                    }
                  >
                    {t('catalog.edit.photos.delete')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {capturing ? (
        <PhotoCaptureDialog
          onCancel={() => setCapturing(false)}
          onTaken={(file) => {
            setCapturing(false);
            setPicked([file]);
            setPickedTotal(1);
          }}
        />
      ) : null}
      {picked[0] === undefined ? null : (
        <PhotoEditDialog
          file={picked[0]}
          position={pickedTotal - picked.length + 1}
          total={pickedTotal}
          onSend={(edit) => {
            send(picked[0]!, edit);
            setPicked((current) => current.slice(1));
          }}
          onSkip={() => setPicked((current) => current.slice(1))}
          onCancel={() => setPicked([])}
          onUnreadable={(reason) => {
            fail(reason);
            setPicked((current) => current.slice(1));
          }}
        />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={input}
          id="photo-upload"
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          className="peer sr-only"
          disabled={picked.length > 0 || room <= 0}
          onChange={(event) => pick(event.target.files)}
        />
        <label
          htmlFor="photo-upload"
          className={`inline-flex h-(--mp-size-control) items-center justify-center rounded-md border border-line-control bg-surface px-4 font-medium text-fg peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus ${
            picked.length > 0 || room <= 0
              ? 'cursor-not-allowed text-fg-muted'
              : 'cursor-pointer hover:bg-muted'
          }`}
        >
          {uploading > 0 ? t('catalog.edit.photos.uploading') : t('catalog.edit.photos.add')}
        </label>
        {cameraOffered ? (
          <Button
            variant="secondary"
            disabled={picked.length > 0 || room <= 0 || capturing}
            onClick={() => setCapturing(true)}
          >
            {t('catalog.edit.photos.capture.open')}
          </Button>
        ) : null}
        <span className="text-sm text-fg-muted">{t('catalog.edit.photos.formats')}</span>
      </div>
    </Card>
  );
}
