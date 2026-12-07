'use client';

import { Banner, Button, Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { PHOTO_REMOVE_REASONS, type ReviewDetail, type ReviewPhoto } from './types.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** The panel's own route of one rendition (the BFF passes only these two sizes on). */
export const moderationPhotoSrc = (photoId: string, size: 'thumb' | 'large'): string | null =>
  UUID.test(photoId)
    ? `/api/reviews/admin/moderation/photos/${encodeURIComponent(photoId.toLowerCase())}/${size}`
    : null;

/**
 * The photos of one review for a moderator (reviews v2 phase 6): each thumbnail opens the large
 * photo in a new tab, and a moderator with the key may take one photo off with a reason. The
 * change goes through the guarded call, so the shared step-up dialog asks for the two-step code;
 * a cancelled code leaves everything as it was.
 */
export function ReviewPhotos({
  detail,
  canModerate,
  csrfToken,
  onChanged,
}: {
  readonly detail: ReviewDetail;
  readonly canModerate: boolean;
  readonly csrfToken: string;
  /** The review after the photo went (the API answers the whole review). */
  readonly onChanged: (detail: ReviewDetail) => void;
}) {
  const t = useTranslations('reviews-moderation.photos');
  const guarded = useGuardedCall();
  const photos = (detail.photos ?? []).filter((photo) => UUID.test(photo.id));
  const [removing, setRemoving] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<'removed' | 'error' | null>(null);
  const busy = useRef(false);
  if (photos.length === 0) return null;

  async function remove(photo: ReviewPhoto) {
    if (reason === '' || busy.current) return;
    busy.current = true;
    setPending(true);
    setNotice(null);
    const result = await guarded<ReviewDetail>(
      'POST',
      `reviews/admin/moderation/${encodeURIComponent(detail.id)}/photos/${encodeURIComponent(photo.id)}/remove`,
      { reasonCode: reason },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (result.ok) {
      setRemoving(null);
      setReason('');
      setNotice('removed');
      onChanged(result.body);
      return;
    }
    if (isStepUpCancelled(result)) return;
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setNotice('error');
  }

  return (
    <section aria-labelledby="review-photos" className="flex flex-col gap-2">
      <h3 id="review-photos" className="text-sm font-medium">
        {t('title')}
      </h3>
      <p className="text-sm text-fg-muted">{t('intro')}</p>
      {notice === 'removed' ? <Banner tone="success">{t('removed')}</Banner> : null}
      {notice === 'error' ? <Banner tone="critical">{t('error')}</Banner> : null}
      <ul className="flex flex-wrap gap-3">
        {photos.map((photo, index) => {
          const n = index + 1;
          const thumb = moderationPhotoSrc(photo.id, 'thumb');
          const large = moderationPhotoSrc(photo.id, 'large');
          return (
            <li
              key={photo.id}
              className={
                removing === photo.id
                  ? 'flex w-full flex-col gap-3 sm:flex-row sm:items-start'
                  : 'flex w-40 flex-col gap-2'
              }
            >
              <a
                href={large ?? undefined}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('open', { n })}
                className="block w-40 shrink-0 overflow-hidden rounded-lg border border-line bg-muted"
              >
                {thumb === null ? null : (
                  // A JPEG the API wrote; the panel never sends it through an image optimiser.
                  <img
                    src={thumb}
                    alt={t('alt', { n })}
                    width={160}
                    height={160}
                    loading="lazy"
                    className="aspect-square h-40 w-40 object-cover"
                  />
                )}
              </a>
              {!canModerate ? null : removing === photo.id ? (
                <div className="flex min-w-0 flex-1 flex-col gap-2 sm:max-w-sm">
                  <Select
                    label={t('reason')}
                    name="photoReasonCode"
                    value={reason}
                    disabled={pending}
                    help={t('note')}
                    options={[
                      { value: '', label: t('reason-placeholder'), disabled: true },
                      ...PHOTO_REMOVE_REASONS.map((code) => ({
                        value: code,
                        label: t(`reason-code.${code}`),
                      })),
                    ]}
                    onChange={(event) => setReason(event.target.value)}
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="destructive-solid"
                      size="sm"
                      disabled={reason === ''}
                      loading={pending}
                      onClick={() => void remove(photo)}
                    >
                      {t('confirm')}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={pending}
                      onClick={() => {
                        setRemoving(null);
                        setReason('');
                      }}
                    >
                      {t('cancel')}
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={t('remove-label', { n })}
                  disabled={pending}
                  onClick={() => {
                    setRemoving(photo.id);
                    setReason('');
                    setNotice(null);
                  }}
                >
                  {t('remove')}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
