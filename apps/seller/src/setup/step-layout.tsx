import { Icon } from '@mondapac/ui';
import type { ReactNode } from 'react';

// The full-page layout of a setup step (sign-up form v1, 2026-12-26): the cards fill the page, what
// helps with them stands in a column of its own from 1200 px and below them on anything smaller.

/** The space at the sides of everything on the page. */
export const STEP_PAD = 'px-4 md:px-8 min-[106.25rem]:px-10';

/** The form of a step: it fills the page, so that its bar stays at the bottom of the screen. */
export const STEP_FORM = 'flex flex-1 flex-col';

const STICKY =
  'min-[75rem]:sticky min-[75rem]:top-[calc(var(--mp-size-topbar)+1.75rem)] min-[75rem]:self-start';

/** The cards of a step, two side by side on a very wide screen; a last one alone takes the row. */
const CARDS =
  'grid min-w-0 grid-cols-1 gap-4 md:gap-5 min-[125rem]:grid-cols-2 min-[125rem]:[&>:last-child:nth-child(odd)]:col-span-2';

export function StepBody({
  top,
  aside,
  foldedAs,
  children,
}: {
  /** Messages about the whole step, over the full width. */
  readonly top?: ReactNode;
  /** The column beside the cards. */
  readonly aside?: ReactNode;
  /** On a phone the column folds away behind this line, above the cards. */
  readonly foldedAs?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className={`flex flex-1 flex-col gap-4 pb-6 md:gap-5 ${STEP_PAD}`}>
      {foldedAs === undefined ? null : (
        <details className="group -mt-2 md:hidden">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-medium text-link [&::-webkit-details-marker]:hidden">
            <Icon name="help" />
            {foldedAs}
            <Icon name="chevron-down" className="group-open:rotate-180" />
          </summary>
          <div className="mt-2 flex flex-col gap-4">{aside}</div>
        </details>
      )}
      {top}
      <div
        className={
          aside === undefined
            ? ''
            : 'grid grid-cols-1 gap-4 md:gap-5 min-[75rem]:grid-cols-[minmax(0,1fr)_20rem] min-[75rem]:gap-6 min-[106.25rem]:grid-cols-[minmax(0,1fr)_22.5rem] min-[106.25rem]:gap-8 min-[125rem]:grid-cols-[minmax(0,1fr)_26.25rem]'
        }
      >
        <div className={CARDS}>{children}</div>
        {aside === undefined ? null : (
          <div
            className={`flex min-w-0 flex-col gap-4 md:gap-5 ${foldedAs === undefined ? '' : 'max-md:hidden'} ${STICKY}`}
          >
            {aside}
          </div>
        )}
      </div>
    </div>
  );
}

/** Two fields that belong together: side by side from 760 px. */
export function Pair({ children }: { readonly children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-start gap-x-5 gap-y-4 md:grid-cols-2">{children}</div>
  );
}

/**
 * The buttons of a step, always at the bottom of the screen. `data-step-bar` keeps a focused field
 * and the toasts above it (packages/ui styles.css).
 */
export function StepBar({ children }: { readonly children: ReactNode }) {
  return (
    <div
      data-step-bar=""
      className={`sticky bottom-0 z-20 flex items-center gap-3 border-t border-line bg-surface pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:justify-end ${STEP_PAD}`}
    >
      {children}
    </div>
  );
}
