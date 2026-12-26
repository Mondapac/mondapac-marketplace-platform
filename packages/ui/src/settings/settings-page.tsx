'use client';

import type { FormEvent, ReactNode } from 'react';
import { Badge } from '../form/badge.tsx';
import { SettingsTitle } from './settings-title.tsx';
import { useUnsavedChangesGuard, type LeaveLabels } from './unsaved-changes-guard.tsx';

export interface SettingsPageProps {
  /** The page's h1. */
  readonly title: string;
  /** "Last changed by Sara K. · 2 days ago": the caller writes the text. */
  readonly lastChanged?: {
    readonly text: string;
    readonly historyHref?: string;
    /** With `historyHref` or `onHistory`: the link's words ("View history"). */
    readonly historyLabel?: string;
    /** Opens the history in place (a drawer); the link is then a button. */
    readonly onHistory?: () => void;
    /** Whether that drawer is open (`aria-expanded`). */
    readonly historyOpen?: boolean;
    /** An ISO instant: the text becomes a `<time>` for assistive technology. */
    readonly dateTime?: string;
  };
  /** A label beside the title in a pill: "Saved version 3", "Built-in defaults in force". */
  readonly status?: string;
  /** A ready-made badge beside the title (a record's status with its icon), instead of `status`. */
  readonly statusBadge?: ReactNode;
  /** Buttons at the end of the header (help). The pin star is in the top bar, not here. */
  readonly actions?: ReactNode;
  /** A read-only, conflict or error-summary `Banner` above the sections. */
  readonly banner?: ReactNode;
  /** Present: the sections and the save bar are one form, and Save submits it. */
  readonly onSubmit?: () => void;
  /** The `SaveBar`, inside the form, after the sections. */
  readonly saveBar?: ReactNode;
  /** True while a field differs from the saved value: leaving the page asks first. */
  readonly dirty?: boolean;
  /** How many changes are unsaved: the leave message says it ("You have 2 unsaved changes on ..."). */
  readonly dirtyCount?: number;
  readonly leave?: LeaveLabels;
  /** Dialogs and drawers of the page (the history drawer), outside the form. */
  readonly overlay?: ReactNode;
  /** `SettingsSection`s. */
  readonly children: ReactNode;
}

/**
 * The one frame of a settings page: header (title, last change, actions), a banner
 * slot, the sections, and the save bar. It also guards the page against being left with unsaved
 * changes. The path above the title is the shell's own breadcrumb.
 */
export function SettingsPage({
  title,
  status,
  statusBadge,
  lastChanged,
  actions,
  banner,
  onSubmit,
  saveBar,
  dirty = false,
  dirtyCount = 0,
  leave,
  overlay,
  children,
}: SettingsPageProps) {
  const guard = useUnsavedChangesGuard(
    dirty && leave !== undefined,
    leave ?? { title: '', message: '', stay: '', leave: '' },
    { count: dirtyCount, page: title },
  );
  const body = (
    <>
      {children}
      {saveBar}
    </>
  );
  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <SettingsTitle>{title}</SettingsTitle>
            {statusBadge ?? (status === undefined ? null : <Badge tone="neutral">{status}</Badge>)}
          </div>
          {lastChanged ? (
            <p className="mt-1 text-xs text-fg-muted" data-testid="last-changed">
              {lastChanged.dateTime ? (
                <time dateTime={lastChanged.dateTime}>{lastChanged.text}</time>
              ) : (
                lastChanged.text
              )}
              {lastChanged.historyLabel && lastChanged.onHistory ? (
                <>
                  {' · '}
                  <button
                    type="button"
                    onClick={lastChanged.onHistory}
                    aria-haspopup="dialog"
                    aria-expanded={lastChanged.historyOpen ?? false}
                    className="font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    {lastChanged.historyLabel}
                  </button>
                </>
              ) : lastChanged.historyHref && lastChanged.historyLabel ? (
                <>
                  {' · '}
                  <a href={lastChanged.historyHref} className="font-medium text-link underline">
                    {lastChanged.historyLabel}
                  </a>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
        {actions ? (
          <div className="flex max-w-full shrink-0 items-center gap-2">{actions}</div>
        ) : null}
      </header>
      {banner}
      {onSubmit ? (
        <form
          method="post"
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          {body}
        </form>
      ) : (
        body
      )}
      {guard.dialog}
      {overlay}
    </div>
  );
}
