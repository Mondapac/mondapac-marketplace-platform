'use client';

import type { OrderStepBarStep } from './order-step-bar.tsx';

export interface OrderStepDotsProps {
  readonly steps: readonly OrderStepBarStep[];
  /** The index of the step the order is at. */
  readonly current: number;
  readonly ariaLabel: string;
  /** The one line under the dots, for example "Step 2 of 5 · Accepted". */
  readonly text: string;
  /** Screen-reader words after each step's name. */
  readonly doneText: string;
  readonly pendingText: string;
}

/**
 * The compact form of the order step bar, for a row of a list: one small segment per step (reached
 * ones filled, the current one ringed) and one line of words under it. It is the same steps and
 * state as `OrderStepBar`, which a record's page draws in full; both are built by their caller.
 */
export function OrderStepDots({
  steps,
  current,
  ariaLabel,
  text,
  doneText,
  pendingText,
}: OrderStepDotsProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <ol aria-label={ariaLabel} data-testid="order-step-dots" className="flex items-center gap-1">
        {steps.map((step, index) => (
          <li
            key={step.key}
            aria-current={index === current ? 'step' : undefined}
            className={`h-2 w-5 shrink-0 rounded-full ${
              step.reached ? 'bg-success-fg' : 'border border-line-control bg-muted'
            } ${index === current ? 'ring-2 ring-accent ring-offset-1 ring-offset-surface' : ''}`}
          >
            <span className="sr-only">
              {step.label}
              {step.reached ? doneText : pendingText}
            </span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-fg-muted">{text}</p>
    </div>
  );
}
