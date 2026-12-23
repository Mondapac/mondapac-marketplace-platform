'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Icon } from '../icon/icon.tsx';
import { useModal } from './dialog.tsx';

export interface InspectorPanelProps {
  readonly title: string;
  /** Which record the panel shows; part of the dialog's name. */
  readonly subtitle: string;
  /** Changes when the panel shows another record: focus goes back to the title, which is read. */
  readonly recordKey: string;
  /** Buttons between the title and ✕ (previous and next record). */
  readonly nav?: ReactNode;
  /** The ✕ button's name. */
  readonly closeLabel: string;
  /** Escape, the ✕ button and a click on the dimmed page. */
  readonly onClose: () => void;
  readonly footer: ReactNode;
  readonly children: ReactNode;
}

const CLOSE =
  'flex size-(--mp-size-control) shrink-0 items-center justify-center rounded-md text-fg-secondary hover:bg-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-focus';

/**
 * A narrow modal panel over the page, from the inline end, for the settings of one part of it: the
 * page behind is dimmed (not blurred), does not move and cannot be reached. Full screen on phones.
 * Mount it to open it. Leaving by any way first blurs the focused field, so a field that saves on
 * blur is not lost.
 */
export function InspectorPanel({
  title,
  subtitle,
  recordKey,
  nav,
  closeLabel,
  onClose,
  footer,
  children,
}: InspectorPanelProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const subtitleId = useId();
  useModal(ref, true, heading);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    if (body.current !== null) body.current.scrollTop = 0;
  }, [recordKey]);

  const close = () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && ref.current?.contains(active)) active.blur();
    onClose();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${titleId} ${subtitleId}`}
      data-density="touch"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => {
        // Escape is taken at the key: a browser closes a dialog by itself on a second Escape, past
        // `onCancel`, which would drop what the owner of the panel still has to ask about.
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === ref.current) close();
      }}
      className="m-0 ms-auto h-dvh max-h-none w-full max-w-none cursor-default overflow-hidden bg-transparent p-0 text-start text-fg backdrop:bg-scrim sm:w-(--mp-size-sheet)"
    >
      <div className="flex h-full flex-col border-line bg-surface shadow-(--mp-shadow-elevation-floating) sm:border-s">
        {/* The record's name has the panel's whole width, under the buttons' row. */}
        <div className="border-b border-line py-2 ps-4 pe-2">
          <div className="flex items-center gap-1">
            <h2
              ref={heading}
              id={titleId}
              tabIndex={-1}
              aria-describedby={subtitleId}
              className="min-w-0 flex-1 truncate text-base font-semibold outline-none"
            >
              {title}
            </h2>
            {nav}
            <button type="button" aria-label={closeLabel} onClick={close} className={CLOSE}>
              <Icon name="x" />
            </button>
          </div>
          <p id={subtitleId} className="pe-2 text-sm break-words text-fg-muted">
            {subtitle}
          </p>
        </div>
        <div
          ref={body}
          className="min-h-0 flex-1 scroll-pt-6 overflow-y-auto overscroll-contain px-4 py-4"
        >
          {children}
        </div>
        <div className="border-t border-line px-4 py-3">{footer}</div>
      </div>
    </dialog>
  );
}
