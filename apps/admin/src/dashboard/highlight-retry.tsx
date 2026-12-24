'use client';

import { useRouter } from 'next/navigation';

/**
 * "Try again" of one failed tile of the highlights: reads the page again. It stands above the link
 * that covers the tile.
 */
export function HighlightRetry({
  label,
  name,
}: {
  readonly label: string;
  /** The label with the page's name, for a screen reader: several tiles can fail together. */
  readonly name: string;
}) {
  const router = useRouter();
  return (
    <button
      type="button"
      aria-label={name}
      onClick={() => router.refresh()}
      className="relative z-1 inline-flex min-h-11 items-center self-start text-sm font-medium text-link underline lg:min-h-0"
    >
      {label}
    </button>
  );
}
