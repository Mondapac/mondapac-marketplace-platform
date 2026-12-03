'use client';

import { Button, Dialog, ListThumb } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/**
 * A line's photo on the order page. With a photo it is a button that opens the medium size in a
 * modal (Escape closes it and focus returns to the photo); with none, or a medium that cannot be
 * shown, it is the plain package tile and nothing is clickable.
 */
export function LinePhoto({
  thumb,
  medium,
  name,
}: {
  readonly thumb: string | null;
  readonly medium: string | null;
  readonly name: string;
}) {
  const t = useTranslations('orders.line');
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  if (thumb === null || medium === null) return <ListThumb src={thumb} />;
  return (
    <>
      <button
        type="button"
        aria-label={t('photo-open', { name })}
        onClick={() => setOpen(true)}
        className="shrink-0 cursor-zoom-in rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <ListThumb src={thumb} />
      </button>
      <Dialog
        open={open}
        title={name}
        onClose={() => setOpen(false)}
        actions={<Button onClick={() => setOpen(false)}>{t('photo-close')}</Button>}
      >
        {failed ? (
          <p className="text-sm">{t('photo-failed')}</p>
        ) : (
          <img
            src={medium}
            alt={name}
            onError={() => setFailed(true)}
            className="mx-auto max-h-[60dvh] w-auto max-w-full rounded-md object-contain"
          />
        )}
      </Dialog>
    </>
  );
}
