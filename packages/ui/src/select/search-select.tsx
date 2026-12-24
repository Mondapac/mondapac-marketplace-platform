'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Badge } from '../form/badge.tsx';
import { Button } from '../form/button.tsx';
import { Icon } from '../icon/icon.tsx';
import { ListThumb } from '../list/list-thumb.tsx';
import {
  canPickMore,
  edgeActive,
  filterOptions,
  moveActive,
  pickedFirst,
  showsSearch,
  togglePick,
  type SearchSelectOption,
} from './search-select-logic.ts';

export type { SearchSelectOption } from './search-select-logic.ts';

/** The words the select shows; the caller passes the panel's own copy. */
export interface SearchSelectLabels {
  readonly search: string;
  readonly noResults: string;
  /** Shown when the list has no options at all and nothing is typed (BUG-037). */
  readonly empty?: string;
  readonly loading: string;
  readonly retry: string;
  /** "Remove {name}" as the accessible name of a chip's remove button. */
  readonly remove: (name: string) => string;
  /** Shown when the selection cap is reached. */
  readonly limitReached: (max: number) => string;
  readonly none: string;
}

const DEFAULT_LABELS: SearchSelectLabels = {
  search: 'Search',
  noResults: 'No results',
  loading: 'Loading…',
  retry: 'Try again',
  remove: (name) => `Remove ${name}`,
  limitReached: (max) => `You can pick up to ${max}`,
  none: 'None',
};

/** From this many options a plain list gets a search box (john, 31 Oct). */
export const SEARCH_THRESHOLD = 8;
const SEARCH_DEBOUNCE_MS = 250;
const GAP = 4;
const EDGE = 8;
/** Below this viewport width the list is a bottom sheet. */
const SHEET_QUERY = '(max-width: 639px)';

export interface SearchSelectFixed {
  /** The heading over them. */
  readonly label: string;
  readonly options: readonly SearchSelectOption[];
}

interface BaseProps {
  readonly label: string;
  /** Keep the label for screen readers only: a heading next to the field already says it. */
  readonly hideLabel?: boolean;
  /** The options to show. With `onSearch` these are the server's answer for the current query. */
  readonly options: readonly SearchSelectOption[];
  /**
   * With `onSearch`: the query (trimmed) that `options` answer. Until it is the typed one, Enter
   * does nothing, so it never picks a row of the last search.
   */
  readonly optionsFor?: string;
  readonly placeholder?: string;
  readonly help?: string;
  /** A validation error of the field. */
  readonly error?: string | undefined;
  readonly disabled?: boolean;
  readonly required?: boolean;
  /** The options are being fetched: the list shows a loading row. */
  readonly loading?: boolean;
  /** The fetch failed: the list shows this text with a retry button. */
  readonly loadError?: string | undefined;
  readonly onRetry?: () => void;
  /**
   * Server-side search: called (debounced) with the query whenever it changes, and with '' when
   * the list opens. The options are then not filtered here.
   */
  readonly onSearch?: (query: string) => void;
  /**
   * Choices of another kind than the options ("No brand typed" among brands): under a heading of
   * their own at the foot of the list, always in view and never filtered by the typed text.
   */
  readonly fixed?: SearchSelectFixed | undefined;
  /** Show the search box whatever the option count: for lists that grow. */
  readonly alwaysSearch?: boolean;
  readonly searchThreshold?: number;
  readonly labels?: Partial<SearchSelectLabels>;
  readonly name?: string;
}

export interface SearchSelectSingleProps extends BaseProps {
  readonly multiple?: false;
  readonly value: SearchSelectOption | null;
  readonly onChange: (value: SearchSelectOption | null) => void;
  /** A first row that clears the choice, with this text. */
  readonly clearLabel?: string;
  /** The closed field shows the pick's picture, description and note too, not only its label. */
  readonly detailed?: boolean;
}

export interface SearchSelectMultiProps extends BaseProps {
  readonly multiple: true;
  readonly value: readonly SearchSelectOption[];
  readonly onChange: (value: readonly SearchSelectOption[]) => void;
  /** The most that can be picked. */
  readonly max?: number;
  /** `false`: the picks are not shown as chips, because the page lists them itself. */
  readonly chips?: boolean;
  /** Keep the options in the order given, ticked in place, instead of the picks first. */
  readonly keepOrder?: boolean;
  /** With this text the list has a footer with a button that closes it. */
  readonly doneLabel?: string;
  /** A line in that footer, for example how many of the results show. */
  readonly footer?: string;
  /** The list closed, however it was closed. */
  readonly onClose?: () => void;
}

export type SearchSelectProps = SearchSelectSingleProps | SearchSelectMultiProps;

/**
 * A labelled single or multiple choice list with search. A short plain list stays a list; search
 * shows from {@link SEARCH_THRESHOLD} options and always with `alwaysSearch` or `onSearch` (server
 * search for long lists). The menu has a fixed height and scrolls; on phones it is a bottom sheet.
 * Multiple choice shows the picks as removable chips and keeps them at the top of the list.
 * WAI-ARIA combobox with a listbox: arrows, Home, End, Enter, Escape and type to search; the
 * focused element names the active row with `aria-activedescendant`.
 */
export function SearchSelect(props: SearchSelectProps) {
  const {
    label,
    hideLabel = false,
    options,
    optionsFor,
    placeholder,
    help,
    error,
    disabled = false,
    required = false,
    loading = false,
    loadError,
    onRetry,
    onSearch,
    fixed,
    alwaysSearch = false,
    searchThreshold = SEARCH_THRESHOLD,
    name,
  } = props;
  const labels = { ...DEFAULT_LABELS, ...props.labels };
  const multiple = props.multiple === true;
  const picked: readonly SearchSelectOption[] = props.multiple
    ? props.value
    : props.value === null
      ? []
      : [props.value];
  const max = props.multiple ? props.max : undefined;
  const chips = props.multiple === true && props.chips !== false;
  const keepOrder = props.multiple === true && props.keepOrder === true;
  const doneLabel = props.multiple ? props.doneLabel : undefined;
  const footer = props.multiple ? props.footer : undefined;
  const onClose = props.multiple ? props.onClose : undefined;

  const id = useId();
  const listId = `${id}-list`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const capId = `${id}-cap`;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [sheet, setSheet] = useState(false);
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  // Inside a modal `<dialog>` (top layer, rest of the page inert) the list must be a child of
  // that dialog, or it opens behind it where it cannot be seen or clicked. In a `Popover` it is a
  // child of the panel, or a press in the list would count as one outside and close the panel.
  const [host, setHost] = useState<HTMLElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const server = onSearch !== undefined;

  const searchable = showsSearch({
    optionCount: options.length,
    threshold: searchThreshold,
    always: alwaysSearch,
    server,
  });

  const rows = useMemo(() => {
    const shown = server ? options : filterOptions(options, query);
    return multiple && !keepOrder ? pickedFirst(shown, picked) : shown;
    // `picked` is derived from props.value; the rows follow it.
  }, [options, query, server, multiple, keepOrder, props.value]);

  // The keyboard goes through the found rows, then the fixed ones.
  const reachable = useMemo(
    () => (fixed === undefined ? rows : [...rows, ...fixed.options]),
    [rows, fixed],
  );

  const clearRow = !props.multiple && props.clearLabel !== undefined && props.value !== null;
  const atCap = props.multiple && !canPickMore(picked, max);

  const close = useCallback((focusTrigger: boolean) => {
    setOpen(false);
    setQuery('');
    setActive(-1);
    if (focusTrigger) trigger.current?.focus();
  }, []);

  // Told after the render that closed the list, so the caller's own state is up to date.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) onClose?.();
    wasOpen.current = open;
    // Only a change of `open` counts, not a new function identity.
  }, [open]);

  // Server search: the open list asks for '' once, then for the query after a pause.
  useEffect(() => {
    if (!open || onSearch === undefined) return undefined;
    const timer = setTimeout(() => onSearch(query), query === '' ? 0 : SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // onSearch is the caller's function; a new identity per render must not re-ask.
  }, [open, query]);

  // The first enabled row is active while the user types; the chosen row when the list opens.
  useEffect(() => {
    if (!open) return;
    // A fixed row is never active by itself: Enter after a text nobody has must not pick it.
    const chosen = reachable.findIndex((row) => picked.some((p) => p.value === row.value));
    setActive(query === '' && chosen >= 0 && !multiple ? chosen : edgeActive(rows, 'first'));
  }, [open, query, rows.length]);

  useLayoutEffect(() => {
    if (!open) {
      setPlace(null);
      return undefined;
    }
    setHost(trigger.current?.closest<HTMLElement>('dialog, [data-list-host]') ?? null);
    const place = () => {
      const phone = window.matchMedia(SHEET_QUERY).matches;
      setSheet(phone);
      const anchor = (box.current ?? trigger.current)?.getBoundingClientRect();
      if (phone || anchor === undefined) {
        setPlace({});
        return;
      }
      const below = window.innerHeight - anchor.bottom - GAP - EDGE;
      const above = anchor.top - GAP - EDGE;
      const openUp = below < 200 && above > below;
      setPlace({
        left: Math.max(anchor.left, EDGE),
        width: Math.min(anchor.width, window.innerWidth - 2 * EDGE),
        maxHeight: Math.max(Math.min(openUp ? above : below, doneLabel ? 416 : 320), 0),
        ...(openUp
          ? { bottom: window.innerHeight - anchor.top + GAP }
          : { top: anchor.bottom + GAP }),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (open && place !== null) (searchable ? input.current : trigger.current)?.focus();
  }, [open, place === null, searchable]);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!popup.current?.contains(target) && !box.current?.contains(target)) close(false);
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open, close]);

  useEffect(() => {
    if (active < 0) return;
    document.getElementById(`${id}-opt-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, id]);

  const choose = (option: SearchSelectOption) => {
    if (option.disabled === true) return;
    if (props.multiple) {
      if (atCap && !picked.some((p) => p.value === option.value)) return;
      props.onChange(togglePick(props.value, option, props.max));
      return;
    }
    props.onChange(option);
    close(true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (disabled) return;
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter') {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        setActive(moveActive(reachable, active, 1));
        break;
      case 'ArrowUp':
        setActive(moveActive(reachable, active, -1));
        break;
      case 'Home':
        if (searchable) return; // the search box keeps Home and End for its caret
        setActive(edgeActive(reachable, 'first'));
        break;
      case 'End':
        if (searchable) return;
        setActive(edgeActive(reachable, 'last'));
        break;
      case 'Enter': {
        const stale = server && optionsFor !== undefined && optionsFor !== query.trim();
        const row = stale && active < rows.length ? undefined : reachable[active];
        if (row !== undefined) choose(row);
        break;
      }
      case 'Escape':
        close(true);
        break;
      case 'Tab':
        // The modal phone sheet keeps Tab inside (onPopupKeyDown).
        if (sheet && doneLabel !== undefined) return;
        // With a footer the list is a picker: focus goes back first, so Tab moves on from the field.
        close(doneLabel !== undefined);
        return;
      default:
        return;
    }
    event.preventDefault();
  };

  // A picker's list has buttons too (Done, Try again): Escape closes from them, and on a phone Tab
  // goes round inside the modal sheet.
  const onPopupKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (doneLabel === undefined || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.key === 'Tab' && sheet) {
      event.preventDefault();
      const stops = [
        ...(popup.current?.querySelectorAll<HTMLElement>('input, button:not(:disabled)') ?? []),
      ];
      const at = stops.indexOf(document.activeElement as HTMLElement);
      const step = event.shiftKey ? -1 : 1;
      stops[(at + step + stops.length) % stops.length]?.focus();
    }
  };

  const describedBy = [help ? helpId : null, error ? errorId : null].filter(Boolean).join(' ');
  const summary = multiple ? null : (picked[0]?.label ?? null);
  const detail = !props.multiple && props.detailed === true ? props.value : null;
  const activeId = open && active >= 0 ? `${id}-opt-${active}` : undefined;

  const optionRow = (row: SearchSelectOption, index: number): ReactNode => {
    const selected = picked.some((p) => p.value === row.value);
    const blocked = row.disabled === true || (atCap && !selected);
    return (
      <div
        key={row.value}
        id={`${id}-opt-${index}`}
        role="option"
        aria-selected={selected}
        aria-disabled={blocked || undefined}
        aria-describedby={atCap && !selected ? capId : undefined}
        onMouseDown={(event) => event.preventDefault()}
        onMouseMove={() => {
          if (!blocked && active !== index) setActive(index);
        }}
        onClick={() => {
          if (!blocked) choose(row);
        }}
        className={[
          'flex min-h-(--mp-size-control) cursor-pointer items-center gap-2 px-4 py-2 text-start text-sm',
          blocked ? 'cursor-not-allowed text-fg-muted' : 'text-fg',
          index === active ? 'bg-muted' : '',
        ].join(' ')}
      >
        {row.image === undefined ? null : <ListThumb src={row.image} fit={row.imageFit} />}
        <span className="min-w-0 flex-1">
          <span className={`block ${selected ? 'font-medium' : ''}`}>{row.label}</span>
          {row.description === undefined ? null : (
            <span className="block text-xs text-fg-muted">{row.description}</span>
          )}
        </span>
        {row.note === undefined ? null : <Badge tone="attention">{row.note}</Badge>}
        {selected ? <Icon name="check" className="text-link" /> : null}
      </div>
    );
  };

  const body: ReactNode = (
    <>
      {searchable ? (
        <div className="flex items-center gap-2 border-b border-line px-3 focus-within:border-focus">
          <Icon name="search" className="text-icon" />
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-label={labels.search}
            aria-expanded={true}
            aria-controls={listId}
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            autoComplete="off"
            value={query}
            placeholder={labels.search}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            // No ring on the field: the bar under it carries the focus (focus-within).
            style={{ outline: 'none' }}
            className="h-(--mp-size-control) min-w-0 flex-1 bg-transparent text-fg placeholder:text-fg-muted"
          />
        </div>
      ) : null}
      <div
        id={listId}
        role="listbox"
        aria-label={label}
        aria-multiselectable={multiple || undefined}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div role="presentation" className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
          {clearRow ? (
            <div
              role="option"
              aria-selected={false}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (!props.multiple) props.onChange(null);
                close(true);
              }}
              className="flex min-h-(--mp-size-control) cursor-pointer items-center px-4 text-sm text-fg-muted hover:bg-muted"
            >
              {props.multiple ? null : props.clearLabel}
            </div>
          ) : null}
          {loading ? (
            <p role="status" className="px-4 py-3 text-sm text-fg-muted">
              {labels.loading}
            </p>
          ) : loadError !== undefined ? (
            <div role="alert" className="flex flex-col items-start gap-2 px-4 py-3 text-sm">
              <span className="text-critical-fg">{loadError}</span>
              {onRetry === undefined ? null : (
                <button type="button" onClick={onRetry} className="text-link underline">
                  {labels.retry}
                </button>
              )}
            </div>
          ) : rows.length === 0 ? (
            <p role="status" className="px-4 py-3 text-sm text-fg-muted">
              {query.trim() === '' && labels.empty !== undefined ? labels.empty : labels.noResults}
            </p>
          ) : (
            rows.map(optionRow)
          )}
        </div>
        {fixed === undefined ? null : (
          <div
            role="group"
            aria-labelledby={`${id}-fixed`}
            className="shrink-0 border-t border-line py-1"
          >
            <p id={`${id}-fixed`} className="m-0 px-4 pt-2 pb-1 text-xs font-medium text-fg-muted">
              {fixed.label}
            </p>
            {fixed.options.map((row, index) => optionRow(row, rows.length + index))}
          </div>
        )}
      </div>
      {atCap && max !== undefined ? (
        <p
          id={capId}
          role="status"
          className="border-t border-line px-4 py-2 text-xs text-fg-muted"
        >
          {labels.limitReached(max)}
        </p>
      ) : null}
      {doneLabel === undefined ? null : (
        <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2">
          <p aria-live="polite" className="m-0 min-w-0 text-xs text-fg-muted">
            {footer}
          </p>
          <Button type="button" size="sm" className="max-sm:min-h-11" onClick={() => close(true)}>
            {doneLabel}
          </Button>
        </div>
      )}
    </>
  );

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={`${id}-trigger`}
        className={hideLabel ? 'sr-only' : 'text-sm font-medium text-fg'}
      >
        {label}
      </label>
      <div
        ref={box}
        className={[
          'flex min-h-(--mp-size-control) w-full flex-wrap items-center gap-1.5 rounded-md border bg-surface px-2 py-1',
          // The ring goes round the whole field, like the text field, not round the inner button.
          'has-[[role=combobox]:focus-visible]:outline-2 has-[[role=combobox]:focus-visible]:outline-offset-2 has-[[role=combobox]:focus-visible]:outline-focus',
          error ? 'border-critical-solid' : 'border-line-input',
          disabled ? 'opacity-60' : '',
        ].join(' ')}
      >
        {chips
          ? picked.map((option) => (
              <span
                key={option.value}
                className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted ps-2 text-sm text-fg"
              >
                <span className="truncate">{option.label}</span>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={labels.remove(option.label)}
                  onClick={() => {
                    if (props.multiple)
                      props.onChange(props.value.filter((v) => v.value !== option.value));
                  }}
                  className="inline-flex size-6 items-center justify-center rounded-md text-icon hover:bg-line"
                >
                  <Icon name="x" />
                </button>
              </span>
            ))
          : null}
        <button
          ref={trigger}
          id={`${id}-trigger`}
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && !searchable ? activeId : undefined}
          aria-describedby={describedBy || undefined}
          aria-invalid={error ? true : undefined}
          aria-required={required || undefined}
          disabled={disabled}
          onClick={() => (open ? close(false) : setOpen(true))}
          onKeyDown={onKeyDown}
          className="flex min-h-8 min-w-24 flex-1 items-center justify-between gap-2 px-1 text-start text-fg"
          // The frame carries the focus ring; the global :focus-visible rule would add a second one.
          style={{ outline: 'none' }}
        >
          {detail === null ? (
            <span className={summary === null ? 'text-fg-muted' : 'truncate'}>
              {summary ?? (chips && picked.length > 0 ? '' : (placeholder ?? labels.none))}
            </span>
          ) : (
            <span className="flex min-w-0 flex-1 items-center gap-2">
              {detail.image === undefined ? null : (
                <ListThumb src={detail.image} fit={detail.imageFit} />
              )}
              <span className="min-w-0 flex-1">
                <span className="block break-words">{detail.label}</span>
                {detail.description === undefined ? null : (
                  <span className="block text-xs text-fg-muted">{detail.description}</span>
                )}
              </span>
              {detail.note === undefined ? null : <Badge tone="attention">{detail.note}</Badge>}
            </span>
          )}
          <Icon name="chevron-down" className="text-icon" />
        </button>
        {name === undefined
          ? null
          : picked.map((option) => (
              <input key={option.value} type="hidden" name={name} value={option.value} />
            ))}
      </div>
      {help ? (
        <p id={helpId} className="text-sm text-fg-muted">
          {help}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-sm text-critical-fg">
          {error}
        </p>
      ) : null}
      {open
        ? createPortal(
            <>
              {sheet ? (
                <div aria-hidden="true" className="fixed inset-0 z-40 touch-none bg-fg/40" />
              ) : null}
              <div
                ref={popup}
                onKeyDown={onPopupKeyDown}
                role={sheet ? 'dialog' : undefined}
                aria-modal={sheet || undefined}
                aria-label={sheet ? label : undefined}
                style={{
                  position: 'fixed',
                  ...place,
                  visibility: place === null ? 'hidden' : 'visible',
                }}
                className={[
                  'z-50 flex flex-col overflow-hidden border border-line bg-surface shadow-lg',
                  sheet ? 'inset-x-0 bottom-0 max-h-[70vh] rounded-t-lg' : 'rounded-md',
                ].join(' ')}
              >
                {body}
              </div>
            </>,
            host ?? document.body,
          )
        : null}
    </div>
  );
}
