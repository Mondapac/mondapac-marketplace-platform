import Link from 'next/link';

export interface Chip {
  readonly label: string;
  readonly href: string;
  readonly current: boolean;
  /** Products under it, formatted for the locale, when the source counts them. */
  readonly count?: string;
  /** The count in words for screen readers ("2 products"); the number itself is not read. */
  readonly countLabel?: string;
}

/** Past this many chips a phone folds lines 3 and on behind "Show more" (a row is 2 lines of ~2 chips). */
const FOLD_FROM = 5;

/**
 * The filter chips of a results page. The row wraps onto more lines (no sideways scroll at any
 * width). On phones, when `more` and `less` labels are given and the row is long, lines 3 and on
 * sit behind a "Show more" button built with `<details>` (no script); the chips keep their order.
 */
export function FilterChips({
  label,
  chips,
  more,
  less,
}: {
  readonly label: string;
  readonly chips: readonly Chip[];
  readonly more?: string;
  readonly less?: string;
}) {
  if (chips.length === 0) return null;
  const fold = more !== undefined && less !== undefined && chips.length >= FOLD_FROM;
  return (
    <div className="fchips-wrap">
      {/* The toggle comes first in the markup so `details[open] ~ .fchips` can reach the row;
          CSS puts the button after the chips. */}
      {fold ? (
        <details className="fchips-more">
          <summary>
            <span className="fm-more">{more}</span>
            <span className="fm-less">{less}</span>
          </summary>
        </details>
      ) : null}
      <nav className={fold ? 'fchips fold' : 'fchips'} aria-label={label}>
        {chips.map((chip) => (
          <Link
            key={chip.href}
            href={chip.href}
            aria-current={chip.current ? 'page' : undefined}
            scroll={false}
          >
            {chip.label}
            {chip.count === undefined ? null : (
              <>
                <span className="cnt num" aria-hidden="true">
                  {chip.count}
                </span>
                {chip.countLabel === undefined ? null : (
                  <span className="sr-only">{`, ${chip.countLabel}`}</span>
                )}
              </>
            )}
          </Link>
        ))}
      </nav>
    </div>
  );
}
