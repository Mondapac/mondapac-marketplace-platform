'use client';

import { useId, type ReactNode } from 'react';
import { Icon, type IconName } from '../icon/icon.tsx';

export interface AlertStripProps {
  readonly tone: 'critical' | 'attention';
  readonly icon: IconName;
  readonly title: string;
  readonly body: string;
  /** One button or link; it fills the width on phones. */
  readonly action: ReactNode;
}

const TONE: Record<AlertStripProps['tone'], string> = {
  critical: 'bg-critical-bg text-critical-fg',
  attention: 'bg-attention-bg text-attention-fg',
};

/**
 * A full-width strip under the top bar for something that stops the panel from ringing. It says so
 * with an icon and words, not colour alone, and a screen reader hears it once, when it appears.
 */
export function AlertStrip({ tone, icon, title, body, action }: AlertStripProps) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={`flex flex-col gap-2 border-b border-line px-4 py-2 text-sm sm:flex-row sm:items-center sm:gap-4 sm:px-6 ${TONE[tone]}`}
    >
      <div
        role={tone === 'critical' ? 'alert' : 'status'}
        className="flex min-w-0 flex-1 items-start gap-2"
      >
        <Icon name={icon} className="mt-0.5 shrink-0" />
        <p className="min-w-0">
          <strong id={id} className="font-semibold">
            {title}
          </strong>{' '}
          {body}
        </p>
      </div>
      {action}
    </section>
  );
}
