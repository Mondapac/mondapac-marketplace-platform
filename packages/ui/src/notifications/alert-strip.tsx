'use client';

import { useId, type ReactNode } from 'react';
import { Icon, type IconName } from '../icon/icon.tsx';

export interface AlertStripProps {
  readonly tone: 'critical' | 'attention' | 'info';
  readonly icon: IconName;
  readonly title: string;
  readonly body: string;
  /** The body changes by itself (a countdown): it is read, but not announced at each change. */
  readonly quietBody?: boolean;
  /** One button or link, or two; it fills the width on phones. */
  readonly action: ReactNode;
}

const TONE: Record<AlertStripProps['tone'], string> = {
  critical: 'bg-critical-bg text-critical-fg',
  attention: 'bg-attention-bg text-attention-fg',
  info: 'bg-info-bg text-info-fg',
};

/**
 * A full-width strip under the top bar: something that stops the panel from ringing, or orders that
 * wait for an answer. It says so
 * with an icon and words, not colour alone, and a screen reader hears it once, when it appears.
 */
export function AlertStrip({
  tone,
  icon,
  title,
  body,
  quietBody = false,
  action,
}: AlertStripProps) {
  const id = useId();
  const role = tone === 'critical' ? 'alert' : 'status';
  return (
    <section
      aria-labelledby={id}
      className={`flex flex-col gap-2 border-b border-line px-4 py-2 text-sm sm:flex-row sm:items-center sm:gap-4 sm:px-6 ${TONE[tone]}`}
    >
      <div {...(quietBody ? {} : { role })} className="flex min-w-0 flex-1 items-start gap-2">
        <Icon name={icon} className="mt-0.5 shrink-0" />
        <p className="min-w-0">
          <strong id={id} {...(quietBody ? { role } : {})} className="font-semibold">
            {title}
          </strong>{' '}
          {body}
        </p>
      </div>
      {action}
    </section>
  );
}
