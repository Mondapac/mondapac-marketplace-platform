'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { isolate, ltr } from '../i18n/bidi.ts';
import { Icon } from '../icons/icon.tsx';
import type { GeoPoint, Place } from '../storefront/types.ts';
import { addressLine, locality } from './geo.ts';
import { SearchProblem, type AddressLookup } from './lookup.ts';
import { MIN_QUERY } from './mapbox.ts';

/** Why the live search shows no list: typed too little, too many searches, or it failed. */
type SearchNote = 'short' | SearchProblem['kind'];

export interface AddressSearch {
  readonly query: string;
  /** Sets the text without searching (a picked or cleared address). */
  readonly setQuery: (value: string) => void;
  /** The suggestions shown; null while the list is closed. */
  readonly results: readonly Place[] | null;
  readonly active: number;
  readonly note: SearchNote | null;
  /** A search is waiting for its answer (the list keeps the last results meanwhile). */
  readonly searching: boolean;
  readonly input: RefObject<HTMLInputElement | null>;
  /** The buyer typed: search after the lookup's pause. */
  readonly type: (value: string) => void;
  readonly pick: (place: Place) => void;
  /** Closes the list and the note; a search still waiting is ignored. */
  readonly close: () => void;
  /** Empties the box and takes the keyboard back to it. */
  readonly clear: () => void;
  readonly onKey: (event: KeyboardEvent<HTMLInputElement>) => void;
}

/**
 * The address search of the Deliver to modal and the address book's Add form: one lookup
 * (Mapbox through the buyer site's own routes when `live`, sample places otherwise), the same
 * suggestions, keyboard and notes. `near` ranks towards a point; `onPick` gets the chosen place,
 * whose one-line address then stays in the box.
 */
export function useAddressSearch({
  lookup,
  live,
  near,
  initial = '',
  onPick,
}: {
  readonly lookup: AddressLookup;
  readonly live: boolean;
  readonly near?: GeoPoint | undefined;
  /** What the box starts with (a search the buyer left and came back to). */
  readonly initial?: string;
  readonly onPick: (place: Place) => void;
}): AddressSearch {
  const [query, setQuery] = useState(initial);
  const [results, setResults] = useState<readonly Place[] | null>(null);
  const [active, setActive] = useState(-1);
  const [note, setNote] = useState<SearchNote | null>(null);
  const [searching, setSearching] = useState(false);
  const ticket = useRef(0);
  const input = useRef<HTMLInputElement>(null);

  const close = () => {
    ticket.current++;
    setNote(null);
    setSearching(false);
    setResults(null);
    setActive(-1);
  };
  const type = (value: string) => {
    setQuery(value);
    setActive(-1);
    const mine = ++ticket.current;
    setNote(null);
    setSearching(false);
    if (!value.trim()) {
      setResults(null);
      return;
    }
    if (live && value.trim().length < MIN_QUERY) {
      setResults(null);
      setNote('short');
      return;
    }
    if (live) setSearching(true);
    lookup.search(value, near).then(
      (found) => {
        if (mine !== ticket.current) return;
        setSearching(false);
        setResults(found);
      },
      (error: unknown) => {
        if (mine !== ticket.current) return;
        setSearching(false);
        setResults(null);
        setNote(error instanceof SearchProblem ? error.kind : 'failed');
      },
    );
  };
  const pick = (place: Place) => {
    setResults(null);
    setActive(-1);
    setQuery(addressLine(place));
    input.current?.focus();
    // After the focus, so the host may send the keyboard elsewhere.
    onPick(place);
  };
  const clear = () => {
    close();
    setQuery('');
    input.current?.focus();
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter in the search never submits a surrounding form (the address book's Add form).
    if (event.key === 'Enter') event.preventDefault();
    if (!results) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => Math.min(results.length - 1, Math.max(0, i + step)));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const place = results[active >= 0 ? active : 0];
      if (place) pick(place);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setResults(null);
      setActive(-1);
    }
  };
  return {
    query,
    setQuery,
    results,
    active,
    note,
    searching,
    input,
    type,
    pick,
    close,
    clear,
    onKey,
  };
}

/** The search box, its suggestions and its note, as the Deliver to modal shows them. */
export function AddressSearchField({
  search,
  label,
  className,
}: {
  readonly search: AddressSearch;
  readonly label: string;
  readonly className?: string;
}) {
  const t = useTranslations('deliver');
  const locale = useLocale();
  const ids = useId();
  const listId = `${ids}-list`;
  const optionId = (i: number) => `${ids}-o${i}`;
  const { query, results, active, note, searching } = search;
  const listOpen = results !== null && results.length > 0;
  return (
    <div className={className ? `lmsr ${className}` : 'lmsr'}>
      <label htmlFor={`${ids}-q`}>{label}</label>
      <div className="lmin">
        <Icon name="search" />
        <input
          id={`${ids}-q`}
          ref={search.input}
          role="combobox"
          aria-expanded={listOpen}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-busy={searching || undefined}
          aria-activedescendant={listOpen && active >= 0 ? optionId(active) : undefined}
          autoComplete="off"
          placeholder={t('search-placeholder')}
          // An English address keeps its order in the box of a right-to-left page.
          dir={query === '' ? undefined : 'auto'}
          value={query}
          onChange={(event) => search.type(event.target.value)}
          onKeyDown={search.onKey}
        />
        {query ? (
          <button type="button" aria-label={t('clear')} onClick={search.clear}>
            <Icon name="close" />
          </button>
        ) : null}
      </div>
      {listOpen ? (
        <ul
          className="lmlist"
          id={listId}
          role="listbox"
          aria-label={t('suggestions')}
          aria-busy={searching || undefined}
        >
          {results.map((place, i) => (
            <li
              key={place.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => search.pick(place)}
            >
              <Icon name="pin" />
              <span>
                <b>{isolate(place.street || place.suburb, locale)}</b>
                <small>
                  {place.street
                    ? isolate(locality(place), locale)
                    : t('suburb-line', {
                        region: ltr(place.region, locale),
                        postcode: ltr(place.postcode, locale),
                      })}
                </small>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="lmnone" role="status">
        {note
          ? t(`search-${note}`)
          : searching && !listOpen
            ? t('searching')
            : results?.length === 0
              ? t('no-match')
              : null}
      </p>
    </div>
  );
}
