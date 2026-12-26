'use client';

import {
  Button,
  SearchSelect,
  type SearchSelectFixed,
  type SearchSelectOption,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useSelectLabels } from '../../attributes/select-labels.ts';
import { PickedList } from './picked-list.tsx';
import type { RowSource } from './picker-lookup.ts';

/** The things a picker offers and names. */
export type PickerKind =
  | 'product'
  | 'brand'
  | 'category'
  | 'collection'
  | 'page'
  | 'store'
  | 'offer'
  | 'area'
  | 'promotion'
  | 'popup'
  | 'slide'
  | 'showcase';

/** Where a picker's rows come from: a list held whole, or a search of the server. */
export interface PickerSource {
  /** One thing by id, also one the source does not (yet) know. */
  readonly optionOf: (id: string) => SearchSelectOption;
  readonly offered: readonly SearchSelectOption[];
  readonly loading: boolean;
  /** Set when the offered things could not be read: what to say, and how to try again. */
  readonly failed?: { readonly text: string; readonly onRetry: () => void } | undefined;
  /** A server search; without it the field filters `offered` itself. */
  readonly server?: {
    readonly answers: string;
    readonly onSearch: (text: string) => void;
    readonly total: number | null;
    readonly more: boolean;
    readonly searching: boolean;
    readonly rememberFound: (ids: readonly string[]) => void;
  };
}

/** The server part of a {@link PickerSource}, from a {@link RowSource}. */
export function serverOf<T>(rows: RowSource<T>): NonNullable<PickerSource['server']> {
  const { search } = rows;
  return {
    answers: search.answers,
    onSearch: rows.onSearch,
    total: search.total,
    more: search.more,
    searching: search.kind === 'loading',
    rememberFound: rows.rememberFound,
  };
}

export interface PickerFieldProps {
  readonly kind: PickerKind;
  readonly source: PickerSource;
  readonly label: string;
  /** The words of the closed list where the page calls the things by another name ("Add sellers…"). */
  readonly addLabel?: string | undefined;
  readonly help?: string | undefined;
  readonly error?: string | undefined;
  readonly ids: readonly string[];
  readonly max: number;
  /** Said instead of "3 of 10", where `max` depends on other fields. */
  readonly countText?: string | undefined;
  /** The order matters (chosen and pinned): the rows can be dragged and moved. */
  readonly ordered: boolean;
  readonly disabled: boolean;
  /** Never offered: what the caller holds already in another place. */
  readonly excludeIds?: readonly string[] | undefined;
  /** Buyers see only this many of the picks; said when there are more. */
  readonly shown?: number | undefined;
  /** For a caller that saves each change: the ticks arrive as one change when the list closes. */
  readonly commitOnClose?: boolean | undefined;
  /** More of a pick, under its name in the list (not with `max` 1, which has no list). */
  readonly rowBody?: ((id: string) => ReactNode) | undefined;
  /** Choices that are not things of the source, always offered under a heading of their own. */
  readonly fixed?: SearchSelectFixed | undefined;
  /** The new picks, and how to name one of them. */
  readonly onChange: (ids: string[], nameOf: (id: string) => string) => void;
}

/**
 * Things an admin picks by name (products, collections, pages, stores, popups and the other kinds).
 * A dropdown over the page offers them and ticks several at once; the picks show under it, where they can be reordered (when
 * `ordered`) and removed. With `max` 1 the dropdown holds the one pick itself.
 */
export function PickerField({
  kind,
  source,
  label,
  addLabel,
  help,
  error,
  ids,
  max,
  countText,
  ordered,
  disabled,
  excludeIds,
  shown,
  commitOnClose = false,
  rowBody,
  fixed,
  onChange,
}: PickerFieldProps) {
  const t = useTranslations('picker');
  const selectLabels = useSelectLabels();
  const headingId = useId();
  const picker = useRef<HTMLDivElement>(null);
  // The ticks not handed over yet (`commitOnClose`), while the dropdown is open.
  const [draft, setDraft] = useState<readonly string[] | null>(null);
  const picks = draft ?? ids;
  const { server } = source;
  const optionOf = (id: string): SearchSelectOption =>
    fixed?.options.find((option) => option.value === id) ?? source.optionOf(id);

  // `picked`: the options just ticked; the source learns their rows only with the next render.
  const change = (next: readonly string[], picked: readonly SearchSelectOption[] = []) =>
    onChange(
      [...next],
      (id) => (picked.find((option) => option.value === id) ?? optionOf(id)).label,
    );
  // A caller that saves disables the field meanwhile, which drops the focus: it comes back after.
  const refocus = useRef(false);
  // A layout effect, so the focus is back in the commit that switches the field on (see PickedList).
  useLayoutEffect(() => {
    if (disabled || !refocus.current) return;
    refocus.current = false;
    if (document.activeElement === document.body) {
      picker.current?.querySelector<HTMLElement>('[role="combobox"]')?.focus();
    }
  }, [disabled]);
  const handOver = (next: readonly string[] | null) => {
    if (next === null || next.join(',') === ids.join(',')) return;
    refocus.current = picker.current?.contains(document.activeElement) ?? false;
    change(next);
  };
  // Of the last render: leaving the page with the dropdown open hands the ticks over too.
  const settle = useRef(() => {});
  settle.current = () => {
    setDraft(null);
    handOver(draft);
  };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      settle.current();
    };
  }, []);
  // Pressing a row's button or handle closes the dropdown. The ticks then wait for what the press
  // does, so both arrive as one change; a save started between them would switch the button off.
  const pressing = useRef(false);
  const pressRow = () => {
    if (draft === null || pressing.current) return;
    pressing.current = true;
    const listening = new AbortController();
    const release = () => {
      listening.abort();
      // After the click (or the drop) that follows the release.
      setTimeout(() => {
        pressing.current = false;
        if (mounted.current) settle.current();
      }, 0);
    };
    // A press can also end without a mouseup here: a native drag, or a cancelled pointer.
    for (const event of ['mouseup', 'dragend', 'pointercancel']) {
      window.addEventListener(event, release, { signal: listening.signal });
    }
  };

  const shared = {
    options:
      excludeIds === undefined
        ? source.offered
        : source.offered.filter((option) => !excludeIds.includes(option.value)),
    alwaysSearch: true,
    fixed,
    ...(server === undefined ? {} : { optionsFor: server.answers, onSearch: server.onSearch }),
    loading: source.loading && source.offered.length === 0,
    ...(source.failed === undefined
      ? {}
      : { loadError: source.failed.text, onRetry: source.failed.onRetry }),
    labels: {
      ...selectLabels,
      search: t(`${kind}.search`),
      noResults: t(`${kind}.no-results`),
    },
    disabled,
    ...(help === undefined ? {} : { help }),
    ...(error === undefined ? {} : { error }),
  };

  // Without its list the field cannot name the picks: said in place, not only in the dropdown.
  const unread =
    server === undefined && source.failed !== undefined ? (
      <p className="m-0 flex flex-wrap items-center gap-x-2 text-sm text-critical-fg">
        {source.failed.text}
        <Button type="button" variant="link" size="sm" onClick={source.failed.onRetry}>
          {selectLabels.retry}
        </Button>
      </p>
    ) : null;

  if (max === 1) {
    const [id] = ids;
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <SearchSelect
          {...shared}
          label={label}
          placeholder={t(`${kind}.choose`)}
          clearLabel={t('clear')}
          detailed
          value={id === undefined ? null : optionOf(id)}
          onChange={(option) => {
            if (option !== null) server?.rememberFound([option.value]);
            change(option === null ? [] : [option.value], option === null ? [] : [option]);
          }}
        />
        {unread}
      </div>
    );
  }

  const count = countText ?? t('count', { count: picks.length, max });
  const more =
    server === undefined || source.failed !== undefined
      ? null
      : server.searching
        ? t('searching')
        : !server.more
          ? null
          : server.total === null
            ? t('more-unknown', { shown: source.offered.length })
            : t('more', { shown: source.offered.length, total: server.total });

  return (
    <div className="flex min-w-0 flex-col gap-2" role="group" aria-labelledby={headingId}>
      <div className="flex items-baseline justify-between gap-3">
        <span id={headingId} className="text-sm font-medium text-fg">
          <bdi>{label}</bdi>
        </span>
        <span className="shrink-0 text-sm text-fg-muted">{count}</span>
      </div>
      <div ref={picker}>
        <SearchSelect
          {...shared}
          multiple
          chips={false}
          keepOrder
          hideLabel
          label={t('add-to', { label })}
          placeholder={addLabel ?? t(`${kind}.add`)}
          max={max}
          doneLabel={t('done')}
          footer={more === null ? count : `${count} · ${more}`}
          value={picks.map(optionOf)}
          onChange={(options) => {
            const next = options.map((option) => option.value);
            server?.rememberFound(next);
            if (commitOnClose) setDraft(next);
            else change(next, options);
          }}
          onClose={() => {
            if (!pressing.current) settle.current();
          }}
        />
      </div>
      {unread}
      {/* Not a control: it only notes that a press inside the list has begun. */}
      <div onMouseDownCapture={pressRow}>
        <PickedList
          rows={picks.map(optionOf)}
          detailed={kind === 'page'}
          ordered={ordered}
          disabled={disabled}
          {...(rowBody === undefined ? {} : { body: rowBody })}
          emptyFocus={picker}
          // While ticks wait, a row's button changes those.
          onChange={(next) => (draft === null ? change(next) : setDraft(next))}
        />
      </div>
      {shown !== undefined && shown > 0 && picks.length > shown ? (
        <p className="m-0 text-sm text-fg-muted">{t('first-shown', { shown })}</p>
      ) : null}
    </div>
  );
}
