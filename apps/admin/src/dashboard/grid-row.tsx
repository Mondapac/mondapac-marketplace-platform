import { gridItemClass } from '@mondapac/ui';
import type { ReactNode } from 'react';

/**
 * One row of the grid whose cards share it: a card that turns out absent leaves no hole, and the
 * row itself is gone while it holds none. Until the menu leaves room for
 * two cards (xl) they stand one under another.
 */
export function Row({ children }: { readonly children: ReactNode }) {
  return (
    <div
      className={`hidden flex-col gap-4 has-[>div:not(:empty)]:flex xl:flex-row ${gridItemClass()}`}
    >
      {children}
    </div>
  );
}

export function Cell({
  wide = false,
  children,
}: {
  /** Two thirds of the row beside another card. */
  readonly wide?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className={`flex min-w-0 empty:hidden ${wide ? 'xl:flex-2' : 'xl:flex-1'}`}>
      {children}
    </div>
  );
}
