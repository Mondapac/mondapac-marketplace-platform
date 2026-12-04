'use client';

import { useState } from 'react';
import { Button } from '../form/button.tsx';
import { Dialog } from '../overlay/dialog.tsx';
import { ListThumb } from '../list/list-thumb.tsx';

export interface PhotoZoomProps {
  readonly thumb: string | null;
  readonly medium: string | null;
  readonly name: string;
  /** Accessible name of the thumbnail button, for example "View photo of Dates". */
  readonly openLabel: string;
  readonly closeLabel: string;
  readonly failedText: string;
}

/**
 * A line's photo. With a photo it is a button that opens a bigger size in a modal (Escape closes
 * it and focus returns to the photo); with none, or a bigger size that cannot be shown, it is the
 * plain package tile and nothing is clickable.
 */
export function PhotoZoom({
  thumb,
  medium,
  name,
  openLabel,
  closeLabel,
  failedText,
}: PhotoZoomProps) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  if (thumb === null || medium === null) return <ListThumb src={thumb} />;
  return (
    <>
      <button
        type="button"
        aria-label={openLabel}
        onClick={() => setOpen(true)}
        className="shrink-0 cursor-zoom-in rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <ListThumb src={thumb} />
      </button>
      <Dialog
        open={open}
        title={name}
        onClose={() => setOpen(false)}
        actions={<Button onClick={() => setOpen(false)}>{closeLabel}</Button>}
      >
        {failed ? (
          <p className="text-sm">{failedText}</p>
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

/** Quantity: plain for one, a bold "× N" badge above one so a multi-unit line cannot be missed. */
export function QuantityBadge({ quantity }: { readonly quantity: number }) {
  if (quantity <= 1) return <>{quantity}</>;
  return (
    <span
      data-testid="qty-badge"
      className="inline-flex items-center rounded-md bg-attention-bg px-2 py-0.5 text-sm font-bold text-attention-fg"
    >
      ×{' '}
      {quantity}
    </span>
  );
}
