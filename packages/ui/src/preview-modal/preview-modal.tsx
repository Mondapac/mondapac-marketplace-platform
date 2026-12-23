'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '../form/button.tsx';
import { IconButton } from '../form/icon-button.tsx';
import { useModal } from '../overlay/dialog.tsx';

export type PreviewDevice = 'desktop' | 'mobile';
/** Every size the switch can offer; Tablet only where the caller asks for it. */
export type PreviewSize = 'desktop' | 'tablet' | 'mobile';

/** The room each size gets: Desktop the dialog's width (up to 1280 px), Tablet 768, Mobile 390. */
const SIZE_WIDTH: Readonly<Record<PreviewSize, string>> = {
  desktop: '',
  tablet: 'max-w-[768px]',
  mobile: 'max-w-[390px]',
};

export interface PreviewModalProps<D extends PreviewSize = PreviewDevice> {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  /** Draws the previewed content for the chosen device; the modal gives it 1280, 768 or 390 px. */
  readonly children: (device: D) => ReactNode;
  /** The sizes offered, in order. Default Desktop, Mobile. */
  readonly devices?: readonly D[];
  /** The size each opening starts on; the first of `devices` when absent. */
  readonly startOn?: D;
  /** A short text under the title: which version this is. */
  readonly state?: ReactNode;
  /** A line at the start of the footer. */
  readonly footerNote?: ReactNode;
  /** Buttons of the footer, before Close. */
  readonly footerActions?: ReactNode;
  /**
   * `sheet`: a phone gets the whole screen, and the title row a ✕. The caller's content then
   * takes the full width at every size (it draws a scaled frame of its own).
   */
  readonly layout?: 'default' | 'sheet';
  /** Controls on the row of the switch, after it (a version choice, Open in new tab). */
  readonly toolbar?: ReactNode;
  /** A line under the switch, such as "Shows your unsaved changes." */
  readonly unsavedNote?: ReactNode;
  readonly labels: {
    readonly desktop: string;
    /** Needed when `devices` holds `tablet`. */
    readonly tablet?: string;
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
export function PreviewModal<D extends PreviewSize = PreviewDevice>({
  open,
  onClose,
  title,
  children,
  devices = ['desktop', 'mobile'] as unknown as readonly D[],
  startOn,
  state,
  footerNote,
  footerActions,
  layout = 'default',
  toolbar,
  unsavedNote,
  labels,
}: PreviewModalProps<D>) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const first: D = startOn ?? devices[0]!;
  const sheet = layout === 'sheet';
  const [device, setDevice] = useState<D>(first);
  useModal(ref, open);
  // Each opening starts on the first size (Desktop), or on the one asked for.
  useEffect(() => {
    if (open) setDevice(first);
  }, [open, first]);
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
      className={`m-auto overflow-y-auto border-line bg-surface p-4 text-start text-fg backdrop:bg-fg/40 sm:p-6 ${
        sheet
          ? 'h-dvh max-h-none w-full max-w-none rounded-none border-0 sm:h-auto sm:max-h-[calc(100dvh-2rem)] sm:w-[min(80rem,calc(100%-2rem))] sm:rounded-lg sm:border'
          : 'max-h-[calc(100dvh-2rem)] w-[min(80rem,calc(100%-2rem))] rounded-lg border'
      }`}
    >
      {open ? (
        <div className={`flex min-w-0 flex-col gap-3 ${sheet ? 'min-h-full' : ''}`}>
          <div className="flex min-w-0 items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id={titleId} className="text-lg font-semibold wrap-anywhere">
                {title}
              </h2>
              {state === undefined ? null : <p className="m-0 text-sm text-fg-muted">{state}</p>}
            </div>
            {sheet ? <IconButton icon="x" label={labels.close} onClick={onClose} /> : null}
          </div>
          <div className={`flex flex-wrap gap-2 ${sheet ? 'items-end gap-x-4' : 'items-center'}`}>
            <div role="group" aria-label={labels.device} className="flex gap-2">
              {devices.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={device === value}
                  onClick={() => setDevice(value)}
                  className={`rounded-md border px-3 py-1.5 text-sm ${
                    device === value ? 'border-accent bg-accent/10 font-medium' : 'border-line'
                  }`}
                >
                  {labels[value] ?? value}
                </button>
              ))}
            </div>
            {toolbar === undefined ? null : (
              <div className="flex flex-wrap items-center gap-2">{toolbar}</div>
            )}
          </div>
          {unsavedNote === undefined ? null : (
            <p className="m-0 text-sm text-fg-muted">{unsavedNote}</p>
          )}
          <div className={`min-w-0 overflow-x-auto ${sheet ? 'flex-1' : ''}`}>
            <div className={`mx-auto min-w-0 ${sheet ? '' : SIZE_WIDTH[device]}`}>
              {children(device)}
            </div>
          </div>
          <div className="sticky -bottom-4 -mx-4 -mb-4 border-t border-line bg-surface px-4 py-4 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6">
            <div className="flex flex-wrap items-center justify-end gap-3">
              {footerNote === undefined ? null : (
                <p className="m-0 min-w-0 flex-1 basis-64 text-sm text-fg-muted">{footerNote}</p>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                {footerActions}
                {/* A sheet on a phone has its ✕ always in reach at the top. */}
                <span className={sheet ? 'hidden sm:contents' : 'contents'}>
                  <Button variant="secondary" onClick={onClose}>
                    {labels.close}
                  </Button>
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
