'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '../form/button.tsx';
import { useModal } from '../overlay/dialog.tsx';

export type PreviewDevice = 'desktop' | 'mobile';

export interface PreviewModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  /** Draws the previewed content for the chosen device; the modal gives it 1280 or 390 px of room. */
  readonly children: (device: PreviewDevice) => ReactNode;
  /** A line under the switch, such as "Shows your unsaved changes." */
  readonly unsavedNote?: ReactNode;
  readonly labels: {
    readonly desktop: string;
    readonly mobile: string;
    /** The name of the Desktop / Mobile switch. */
    readonly device: string;
    readonly close: string;
  };
}

/**
 * The shared preview modal: a wide dialog with a Desktop / Mobile switch around content drawn by
 * the caller (the Footer page, the Showcases page). Opened from a secondary Preview button
 * beside Publish.
 */
export function PreviewModal({
  open,
  onClose,
  title,
  children,
  unsavedNote,
  labels,
}: PreviewModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [device, setDevice] = useState<PreviewDevice>('desktop');
  useModal(ref, open);
  // Each opening starts on Desktop.
  useEffect(() => {
    if (open) setDevice('desktop');
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        const box = ref.current?.getBoundingClientRect();
        if (
          event.target === ref.current &&
          box !== undefined &&
          (event.clientX < box.left ||
            event.clientX > box.right ||
            event.clientY < box.top ||
            event.clientY > box.bottom)
        )
          onClose();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(80rem,calc(100%-2rem))] overflow-y-auto rounded-lg border border-line bg-surface p-4 text-start text-fg backdrop:bg-fg/40 sm:p-6"
    >
      {open ? (
        <div className="flex min-w-0 flex-col gap-3">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <div role="group" aria-label={labels.device} className="flex gap-2">
            {(['desktop', 'mobile'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={device === value}
                onClick={() => setDevice(value)}
                className={`rounded-md border px-3 py-1.5 text-sm ${
                  device === value ? 'border-accent bg-accent/10 font-medium' : 'border-line'
                }`}
              >
                {labels[value]}
              </button>
            ))}
          </div>
          {unsavedNote === undefined ? null : (
            <p className="m-0 text-sm text-fg-muted">{unsavedNote}</p>
          )}
          <div className="min-w-0 overflow-x-auto">
            <div className={`mx-auto min-w-0 ${device === 'mobile' ? 'max-w-[390px]' : ''}`}>
              {children(device)}
            </div>
          </div>
          <div className="sticky -bottom-4 -mx-4 -mb-4 border-t border-line bg-surface px-4 py-4 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6">
            <div className="flex justify-end">
              <Button variant="secondary" onClick={onClose}>
                {labels.close}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
