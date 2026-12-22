'use client';

import { SearchSelect, type SearchSelectOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { useSelectLabels } from '../../attributes/select-labels.ts';
import { PickedList } from './picked-list.tsx';
import { shortId } from './showcase-names.ts';
import {
  thumbOf,
  useProductLookup,
  useProductSearch,
  type PickedProduct,
} from './showcase-product-lookup.ts';

/**
 * A list of products an admin picks by name: chosen products, pinned ones or excluded ones. A
 * dropdown over the page searches the catalogue (photo, name, code) and ticks several at once; the
 * picks show under it, where they can be reordered (when `ordered`) and removed. With `max` 1 the
 * dropdown holds the one pick itself.
 */
export function ShowcaseItemField({
  label,
  help,
  error,
  ids,
  max,
  ordered,
  disabled,
  shown,
  commitOnClose = false,
  excludeIds = [],
  knownNameOf,
  onChange,
}: {
  readonly label: string;
  readonly help?: string;
  readonly error?: string | undefined;
  readonly ids: readonly string[];
  readonly max: number;
  /** The order matters (chosen and pinned): Up and Down buttons show. */
  readonly ordered: boolean;
  readonly disabled: boolean;
  /** Buyers see only this many of the picks; said when there are more. */
  readonly shown?: number | undefined;
  /** For a caller that saves each change: the ticks arrive as one change when the list closes. */
  readonly commitOnClose?: boolean;
  /** Products never offered as a pick (the product a related list belongs to). */
  readonly excludeIds?: readonly string[];
  /** Names the caller already holds, shown until (or without) the field's own lookup. */
  readonly knownNameOf?: (id: string) => string | null;
  /** The new picks, and how to name one of them. */
  readonly onChange: (ids: string[], nameOf: (id: string) => string) => void;
}) {
  const t = useTranslations('content.showcases.editor.items');
  const selectLabels = useSelectLabels();
  const headingId = useId();
  const picker = useRef<HTMLDivElement>(null);
  // The ticks not handed over yet (`commitOnClose`), while the dropdown is open.
  const [draft, setDraft] = useState<readonly string[] | null>(null);
  const picks = draft ?? ids;
  const { productOf, isMissing, remember, retry } = useProductLookup(picks);
  const search = useProductSearch();

  const nameOf = (id: string, product: PickedProduct | null) =>
    product === null
      ? (knownNameOf?.(id) ?? t('unnamed', { id: shortId(id) }))
      : (product.name ?? product.productCode);
  const change = (next: readonly string[]) =>
    onChange([...next], (id) => nameOf(id, productOf(id)));
  // A caller that saves disables the field meanwhile, which drops the focus: it comes back after.
  const refocus = useRef(false);
  useEffect(() => {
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
  // Leaving the page with the dropdown open hands the ticks over too.
  const leave = useRef(() => {});
  leave.current = () => handOver(draft);
  useEffect(() => () => leave.current(), []);

  const noteOf = (id: string, product: PickedProduct | null) =>
    product === null
      ? isMissing(id)
        ? t('not-shown')
        : undefined
      : product.status !== 'published' || product.name === null
        ? t('not-shown')
        : product.offerCount === 0
          ? t('no-seller')
          : undefined;
  const optionOf = (id: string, product: PickedProduct | null): SearchSelectOption => {
    const note = noteOf(id, product);
    return {
      value: id,
      label: nameOf(id, product),
      image: product === null ? null : thumbOf(product),
      ...(product === null ? {} : { description: product.productCode }),
      ...(note === undefined ? {} : { note }),
    };
  };

  const offered = search.found.filter((product) => !excludeIds.includes(product.productId));
  const shared = {
    options: offered.map((product) => optionOf(product.productId, product)),
    optionsFor: search.answers,
    onSearch: (text: string) => {
      retry();
      void search.search(text);
    },
    loading: search.kind === 'loading' && offered.length === 0,
    ...(search.kind === 'failed'
      ? { loadError: t('search-failed'), onRetry: () => void search.search(search.query) }
      : {}),
    labels: { ...selectLabels, search: t('search'), noResults: t('no-results') },
    disabled,
    error,
  };
  const rememberPicks = (options: readonly SearchSelectOption[]) => {
    const values = new Set(options.map((option) => option.value));
    remember(search.found.filter((product) => values.has(product.productId)));
  };

  if (max === 1) {
    const [id] = ids;
    return (
      <SearchSelect
        {...shared}
        label={label}
        help={help}
        placeholder={t('choose-one')}
        clearLabel={t('clear')}
        value={id === undefined ? null : optionOf(id, productOf(id))}
        onChange={(option) => {
          if (option !== null) rememberPicks([option]);
          change(option === null ? [] : [option.value]);
        }}
      />
    );
  }

  const more =
    search.kind === 'loading'
      ? t('searching')
      : search.kind === 'failed' || !search.more
        ? ''
        : search.total === null
          ? t('more-unknown', { shown: search.found.length })
          : t('more', { shown: search.found.length, total: search.total });
  const count = t('count', { count: picks.length, max });
  const footer = more === '' ? count : `${count} · ${more}`;

  return (
    <div className="flex min-w-0 flex-col gap-2" role="group" aria-labelledby={headingId}>
      <div className="flex items-baseline justify-between gap-3">
        <span id={headingId} className="text-sm font-medium text-fg">
          {label}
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
          placeholder={t('add-products')}
          help={help}
          max={max}
          doneLabel={t('done')}
          footer={footer}
          value={picks.map((id) => optionOf(id, productOf(id)))}
          onChange={(options) => {
            rememberPicks(options);
            const next = options.map((option) => option.value);
            if (commitOnClose) setDraft(next);
            else change(next);
          }}
          onClose={() => {
            setDraft(null);
            handOver(draft);
          }}
        />
      </div>
      <PickedList
        rows={picks.map((id) => {
          const product = productOf(id);
          return {
            id,
            name: nameOf(id, product),
            image: product === null ? null : thumbOf(product),
            note: noteOf(id, product),
          };
        })}
        ordered={ordered}
        disabled={disabled}
        emptyFocus={picker}
        // While ticks wait for the dropdown to close, a row's button changes those.
        onChange={(next) => (draft === null ? change(next) : setDraft(next))}
      />
      {shown !== undefined && shown > 0 && picks.length > shown ? (
        <p className="m-0 text-sm text-fg-muted">{t('first-shown', { shown })}</p>
      ) : null}
    </div>
  );
}
