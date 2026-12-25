'use client';

import { Button } from '../form/button.tsx';
import type { RevisionChangeView, RevisionGroup } from './types.ts';

export interface ChangeGroupLabels {
  /** The group's heading, upper-case by style: "Values added"; empty: no heading. */
  readonly title: (group: RevisionGroup) => string;
  readonly field: string;
  readonly before: string;
  readonly after: string;
  /** "Show all 249". */
  readonly showAll: (count: number) => string;
  /** The text a screen reader gets for a sign: "Added", "Removed". */
  readonly added: string;
  readonly removed: string;
}

export interface ChangeGroupProps {
  readonly group: RevisionGroup;
  /** All changes of the group in the revision, which can be more than `changes` holds. */
  readonly count: number;
  /** The changes read so far (the first ones). */
  readonly changes: readonly RevisionChangeView[];
  readonly labels: ChangeGroupLabels;
  /** The chips shown before "Show all"; ten by default. */
  readonly chipLimit?: number;
  /** Opens the Changes view for this revision and group. */
  readonly onShowAll: () => void;
}

const LONG = 60;

/** A before or after value; a long text is marked with a word and a sign, never colour alone. */
function Value({
  text,
  sign,
  word,
  long,
}: {
  readonly text: string;
  readonly sign: '+' | '−';
  readonly word: string;
  readonly long: boolean;
}) {
  return (
    <bdi className="wrap-anywhere">
      {long ? (
        <>
          <span aria-hidden="true">{sign} </span>
          <span className="sr-only">{word}: </span>
        </>
      ) : null}
      {text}
    </bdi>
  );
}

/**
 * One group of a revision's changes. Settings and changes of a value are a Field / Before / After
 * table (two lines per row on a phone); values added or removed and translations are chips, the
 * first ten and then "Show all N", which opens the Changes view on this revision and group.
 */
export function ChangeGroup({
  group,
  count,
  changes,
  labels,
  chipLimit = 10,
  onShowAll,
}: ChangeGroupProps) {
  const asChips = group === 'added' || group === 'removed';
  const shown = asChips ? changes.slice(0, chipLimit) : changes;
  const title = labels.title(group);
  // An empty title draws no heading and names no region (a settings card says the count in its
  // summary line).
  const heading = title === '' ? undefined : `${title} · ${count}`;
  return (
    <section aria-label={heading} className="mt-4 first:mt-0">
      {heading === undefined ? null : (
        <h4 className="mb-2 text-xs font-semibold tracking-wide rtl:tracking-normal text-fg-muted uppercase">
          {heading}
        </h4>
      )}
      {asChips ? (
        <ul className="flex flex-wrap gap-2">
          {shown.map((change, index) => (
            <li
              key={`${change.item ?? ''}-${index}`}
              className="rounded-full bg-neutral-bg px-2.5 py-0.5 text-sm text-neutral-fg"
            >
              <span aria-hidden="true">{group === 'added' ? '+' : '−'} </span>
              <span className="sr-only">{group === 'added' ? labels.added : labels.removed}: </span>
              <bdi>{change.item ?? change.label}</bdi>
            </li>
          ))}
        </ul>
      ) : (
        <div role="table" aria-label={heading} className="text-sm">
          <div
            role="row"
            className="grid-cols-3 gap-3 px-1 pb-1 text-fg-muted max-lg:sr-only lg:grid"
          >
            <span role="columnheader">{labels.field}</span>
            <span role="columnheader">{labels.before}</span>
            <span role="columnheader">{labels.after}</span>
          </div>
          {shown.map((change, index) => {
            const long = change.before.length > LONG || change.after.length > LONG;
            return (
              <div
                key={`${change.label}-${change.item ?? ''}-${change.locale ?? ''}-${index}`}
                role="row"
                className="grid grid-cols-1 gap-1 border-t border-line px-1 py-2 lg:grid-cols-3 lg:gap-3"
              >
                <span role="cell" className="font-medium wrap-anywhere text-fg">
                  {change.label}
                  {change.item !== null || change.locale !== null ? (
                    <span className="font-normal text-fg-muted">
                      {' '}
                      <bdi>{[change.item, change.locale].filter(Boolean).join(' · ')}</bdi>
                    </span>
                  ) : null}
                </span>
                {change.before === '' ? (
                  // A field named without its values (a settings history): no Before to show, so
                  // the phone layout drops the line instead of an empty "Before:".
                  <span role="cell" className="max-lg:hidden" />
                ) : (
                  <span role="cell" className="text-fg-muted">
                    <span className="me-1 lg:hidden">{labels.before}:</span>
                    <Value text={change.before} sign="−" word={labels.before} long={long} />
                  </span>
                )}
                <span role="cell" className="text-fg">
                  <span className="me-1 text-fg-muted lg:hidden">{labels.after}:</span>
                  <Value text={change.after} sign="+" word={labels.after} long={long} />
                </span>
              </div>
            );
          })}
        </div>
      )}
      {count > shown.length ? (
        <div className="mt-2">
          <Button variant="link" size="sm" onClick={onShowAll}>
            {labels.showAll(count)}{' '}
            <span aria-hidden="true" className="inline-block rtl:-scale-x-100">
              →
            </span>
          </Button>
        </div>
      ) : null}
    </section>
  );
}
