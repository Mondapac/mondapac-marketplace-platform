'use client';

import { Icon } from '../icon/icon.tsx';
import { useDesktop } from '../list/use-desktop.ts';

export interface OrderStepBarStep {
  readonly key: string;
  readonly label: string;
  /** The time already formatted for the reader; empty while the step is waiting. */
  readonly when: string;
  readonly reached: boolean;
}

export interface OrderStepBarProps {
  readonly steps: readonly OrderStepBarStep[];
  readonly current: number;
  readonly ariaLabel: string;
  /** The one line shown on a phone, for example "Step 2 of 5 · Accepted". */
  readonly phoneText: string;
  /** Screen-reader words after each step's name. */
  readonly doneText: string;
  readonly pendingText: string;
}

/**
 * Where the order is, as a row of steps; a phone shows one line instead. The caller builds the
 * labels and times (its own language and zone), so both panels draw the same bar.
 */
export function OrderStepBar({
  steps,
  current,
  ariaLabel,
  phoneText,
  doneText,
  pendingText,
}: OrderStepBarProps) {
  const desktop = useDesktop();
  if (!desktop) {
    return (
      <p data-testid="order-steps-phone" className="text-sm font-medium text-fg">
        {phoneText}
      </p>
    );
  }
  return (
    <ol
      aria-label={ariaLabel}
      data-testid="order-steps"
      className="grid w-full gap-2"
      style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
    >
      {steps.map((step, index) => {
        const isCurrent = index === current;
        return (
          <li key={step.key} aria-current={isCurrent ? 'step' : undefined} className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs ${
                  step.reached
                    ? 'bg-success-fg text-surface'
                    : 'border border-line-control bg-muted'
                } ${isCurrent ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface' : ''}`}
              >
                {step.reached ? <Icon name="check" /> : index + 1}
              </span>
              <span
                aria-hidden="true"
                className={`h-0.5 flex-1 rounded-full ${
                  index < current ? 'bg-success-fg' : 'bg-muted'
                } ${index === steps.length - 1 ? 'invisible' : ''}`}
              />
            </div>
            <p className={`mt-1 text-sm ${isCurrent ? 'font-semibold text-fg' : 'text-fg-muted'}`}>
              {step.label}
              <span className="sr-only">{step.reached ? doneText : pendingText}</span>
            </p>
            <p className="text-xs text-fg-muted">{step.when}</p>
          </li>
        );
      })}
    </ol>
  );
}
