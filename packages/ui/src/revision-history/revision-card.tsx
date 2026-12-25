'use client';

import { useId, type ReactNode } from 'react';

export interface RevisionCardProps {
  /** "Revision 2", or a settings change's "Sara K. · 18 Dec 2026, 10:45 am". */
  readonly title: ReactNode;
  /** "Bulk change" and similar labels, drawn as badges by the page. */
  readonly badges?: ReactNode;
  /** The one-line summary: "249 values added · Longest text changed". */
  readonly summary: string;
  /** "Sara K. · 18 Dec 2026, 10:45 am", on one line; none when the title already says it. */
  readonly meta?: ReactNode;
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly children?: ReactNode;
}

/**
 * One revision as a collapsed card: a single header line (number, summary, who, when) that opens
 * the grouped changes. The header is one button, so the whole line is the target and the state is
 * read out (`aria-expanded`).
 */
export function RevisionCard({
  title,
  badges,
  summary,
  meta,
  open,
  onToggle,
  children,
}: RevisionCardProps) {
  const bodyId = useId();
  return (
    <li className="rounded-md border border-line">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
        className="flex w-full items-start gap-3 rounded-md p-4 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <span aria-hidden="true" className="mt-0.5 inline-block text-fg-muted rtl:-scale-x-100">
          {open ? '▾' : '▸'}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-fg">{title}</span>
            {badges}
          </span>
          <span className="text-sm wrap-anywhere text-fg">{summary}</span>
          {meta === undefined ? null : <span className="text-sm text-fg-muted">{meta}</span>}
        </span>
      </button>
      <div id={bodyId} hidden={!open} className="border-t border-line p-4">
        {open ? children : null}
      </div>
    </li>
  );
}
