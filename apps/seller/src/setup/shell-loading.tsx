'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { SETUP_ROOT } from './steps.ts';

/**
 * The placeholder of a panel page. The setup steps have the whole screen, so theirs has no column
 * for a menu that is not coming.
 */
export function ShellLoading({
  label,
  children,
}: {
  readonly label: string;
  /** The placeholder of every other page, with the panel's menu. */
  readonly children: ReactNode;
}) {
  const step = usePathname().startsWith(`${SETUP_ROOT}/`);
  if (!step) return children;
  return (
    <div className="flex min-h-screen flex-col bg-page">
      <div
        aria-hidden="true"
        className="h-(--mp-size-topbar-phone) border-b border-line bg-surface md:h-(--mp-size-topbar)"
      />
      <main aria-busy="true" className="flex flex-1 flex-col gap-5 px-4 py-6 md:px-8">
        <span role="status" className="sr-only">
          {label}
        </span>
        <div aria-hidden="true" className="flex flex-col gap-5 motion-safe:animate-pulse">
          <span className="h-7 w-1/3 rounded-sm bg-muted" />
          <span className="h-40 rounded-lg border border-line bg-surface" />
          <span className="h-40 rounded-lg border border-line bg-surface" />
        </div>
      </main>
    </div>
  );
}
