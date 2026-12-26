'use client';

import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import type { AskedPart } from './asked-changes.ts';
import { AskedReason } from './asked-reason.tsx';
import type { RequestedChange } from './types.ts';

/**
 * The input of a part, or the reviewer's reason above it when a change of that part was asked. The
 * reason names the group around both, so that a screen reader says it on the way into the input.
 */
export function AskedField({
  part,
  asked,
  name,
  children,
}: {
  readonly part: AskedPart;
  readonly asked: readonly RequestedChange[];
  /** The Market's own name for the part; left out: the panel's. */
  readonly name?: string;
  readonly children: ReactNode;
}) {
  const t = useTranslations('sellers.asked');
  const reasonId = useId();
  const change = asked.find((one) => one.part === part);
  if (change === undefined) return children;
  return (
    <div
      data-asked={part}
      role="group"
      aria-labelledby={reasonId}
      tabIndex={-1}
      className="flex flex-col gap-3 outline-none"
    >
      <div id={reasonId}>
        <Banner
          tone={change.changed === true ? 'info' : 'attention'}
          title={t(change.changed === true ? 'field-changed' : 'field', {
            name: name ?? t(`part.${part}`),
          })}
        >
          <AskedReason change={change} />
        </Banner>
      </div>
      {children}
    </div>
  );
}

/**
 * Moves the focus to the part the seller opened from the list, once, as soon as the form is ready,
 * and brings the reason above it into view. A part with nothing to type in takes the focus itself.
 */
export function useFocusAsked(
  form: RefObject<HTMLFormElement | null>,
  fix: AskedPart | null,
  ready = true,
): void {
  const done = useRef(false);
  useEffect(() => {
    if (fix === null || !ready || done.current) return;
    done.current = true;
    const box = form.current?.querySelector<HTMLElement>(`[data-asked="${fix}"]`);
    const target =
      box?.querySelector<HTMLElement>('input[type="radio"]:checked') ??
      box?.querySelector<HTMLElement>(
        'input:not([type="hidden"], [type="checkbox"]), select, button',
      ) ??
      box?.querySelector<HTMLElement>('input[type="checkbox"]') ??
      box;
    if (!box || !target) return;
    target.focus({ preventScroll: true });
    box.scrollIntoView({ block: 'center' });
  }, [form, fix, ready]);
}
