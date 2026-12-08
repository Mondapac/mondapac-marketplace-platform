import { Children, type ReactNode } from 'react';

/**
 * A labelled group of cards on a seller tab (seller page v2, phase 5). "Takes effect now" holds
 * switches and actions that ask for confirmation (or a code) and apply when confirmed; "Saved with
 * Save" holds values that wait for the one save bar. A group with nothing to show renders nothing.
 */
export function SaveGroup({
  kind,
  title,
  hint,
  children,
}: {
  readonly kind: 'now' | 'save' | 'own';
  readonly title: string;
  readonly hint: string;
  readonly children: ReactNode;
}) {
  if (Children.toArray(children).length === 0) return null;
  return (
    <section aria-labelledby={`seller-group-${kind}`} className="flex flex-col gap-4">
      <div>
        <h2 id={`seller-group-${kind}`} className="m-0 text-base font-semibold text-ink">
          {title}
        </h2>
        <p className="m-0 text-sm text-ink-muted">{hint}</p>
      </div>
      {children}
    </section>
  );
}
