'use client';

import { Select, TextAreaField, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ProductPickerField } from '../../shared/picker/product-picker-field.tsx';
import { ImageChooser } from './image-chooser.tsx';
import type { EditBlock, NewBlockType } from './editor-model.ts';
import { slashMatches, slashQuery } from './slash-menu.ts';
import { LIMITS } from './types.ts';

export interface BlockFieldsProps {
  readonly block: EditBlock;
  readonly set: (block: EditBlock) => void;
  readonly disabled: boolean;
  /** The block's name with its number ("Block 3: Image"). */
  readonly name: string;
  readonly error: string | undefined;
  readonly imageError: string | undefined;
  readonly canUpload: boolean;
  readonly csrfToken: string;
  /** The types the "/" menu offers. */
  readonly offered: readonly NewBlockType[];
  /** A paragraph's "/" menu chose a type: the paragraph becomes an empty block of it. */
  readonly onSlash: (type: NewBlockType) => void;
  /** The seller card's field (the shared seller picker), built by the caller. */
  readonly sellerField: (block: Extract<EditBlock, { type: 'seller_card' }>) => ReactNode;
}

/** The fields of one block, by its type. */
export function BlockFields(props: BlockFieldsProps) {
  const { block, set, disabled, error } = props;
  const t = useTranslations('blog.editor');
  switch (block.type) {
    case 'paragraph':
      return <ParagraphField {...props} block={block} />;
    case 'heading':
      return (
        <>
          <Select
            label={t('block.level')}
            value={String(block.level)}
            disabled={disabled}
            options={[
              { value: '2', label: t('block.level-2') },
              { value: '3', label: t('block.level-3') },
            ]}
            onChange={(event) => set({ ...block, level: event.target.value === '3' ? 3 : 2 })}
          />
          <TextField
            data-main=""
            label={t('block.text')}
            value={block.text}
            maxLength={LIMITS.heading}
            disabled={disabled}
            error={
              error ??
              (block.text.length > LIMITS.heading
                ? t('block.too-long', { max: LIMITS.heading })
                : undefined)
            }
            help={`${block.text.length} / ${LIMITS.heading}`}
            onChange={(event) => set({ ...block, text: event.target.value })}
          />
        </>
      );
    case 'list':
      return (
        <>
          <Select
            label={t('block.list-kind')}
            value={block.ordered ? 'ordered' : 'bullets'}
            disabled={disabled}
            options={[
              { value: 'bullets', label: t('block.bullets') },
              { value: 'ordered', label: t('block.numbered') },
            ]}
            onChange={(event) => set({ ...block, ordered: event.target.value === 'ordered' })}
          />
          <TextAreaField
            data-main=""
            label={t('block.items')}
            help={t('block.items-help', { max: LIMITS.listItems })}
            placeholder={block.hint}
            value={block.text}
            rows={4}
            disabled={disabled}
            error={error}
            onChange={(event) => set({ ...block, text: event.target.value })}
          />
        </>
      );
    case 'quote':
      return (
        <>
          <TextAreaField
            data-main=""
            label={t('block.text')}
            value={block.text}
            rows={3}
            maxLength={LIMITS.quote}
            disabled={disabled}
            error={error}
            counter={`${block.text.length} / ${LIMITS.quote}`}
            placeholder={block.hint}
            onChange={(event) => set({ ...block, text: event.target.value })}
          />
          <TextField
            label={t('block.attribution')}
            optionalLabel={t('optional')}
            value={block.by}
            maxLength={LIMITS.quoteBy}
            disabled={disabled}
            onChange={(event) => set({ ...block, by: event.target.value })}
          />
        </>
      );
    case 'tip':
      return (
        <>
          <TextField
            label={t('block.tip-title')}
            optionalLabel={t('optional')}
            value={block.title}
            maxLength={LIMITS.tipTitle}
            disabled={disabled}
            onChange={(event) => set({ ...block, title: event.target.value })}
          />
          <TextAreaField
            data-main=""
            label={t('block.text')}
            value={block.text}
            rows={3}
            maxLength={LIMITS.tip}
            disabled={disabled}
            error={error}
            counter={`${block.text.length} / ${LIMITS.tip}`}
            placeholder={block.hint}
            onChange={(event) => set({ ...block, text: event.target.value })}
          />
        </>
      );
    case 'image':
      return (
        <>
          <ImageChooser
            imageId={block.imageId}
            onChange={(imageId) => set({ ...block, imageId })}
            disabled={disabled}
            canUpload={props.canUpload}
            csrfToken={props.csrfToken}
            error={props.imageError}
            name={props.name}
            altEmpty={block.alt.trim() === ''}
            focusAlt={() =>
              document
                .querySelector<HTMLInputElement>(`[data-alt-for="${block.key}"] input`)
                ?.focus()
            }
          />
          <div data-alt-for={block.key}>
            <TextField
              label={t('block.image-alt')}
              help={t('block.image-alt-help')}
              value={block.alt}
              maxLength={LIMITS.imageAlt}
              disabled={disabled}
              onChange={(event) => set({ ...block, alt: event.target.value })}
            />
          </div>
          <TextField
            label={t('block.image-caption')}
            optionalLabel={t('optional')}
            value={block.caption}
            maxLength={LIMITS.imageCaption}
            disabled={disabled}
            onChange={(event) => set({ ...block, caption: event.target.value })}
          />
        </>
      );
    case 'product_cards':
      return (
        <ProductPickerField
          label={t('block.products')}
          help={t('block.products-help', { max: LIMITS.productCards })}
          error={error}
          ids={block.productIds}
          max={LIMITS.productCards}
          ordered
          disabled={disabled}
          onChange={(productIds) => set({ ...block, productIds })}
        />
      );
    case 'seller_card':
      return <>{props.sellerField(block)}</>;
    case 'kept':
      return <p className="text-fg-muted">{t('block.kept-text')}</p>;
  }
}

/** A paragraph, whose field opens the "/" menu of block types. */
function ParagraphField({
  block,
  set,
  disabled,
  error,
  offered,
  onSlash,
}: BlockFieldsProps & { readonly block: Extract<EditBlock, { type: 'paragraph' }> }) {
  const t = useTranslations('blog.editor');
  const listId = useId();
  const [active, setActive] = useState(0);
  // The text the menu was closed on with Esc: it stays closed until the text changes.
  const [closedOn, setClosedOn] = useState<string | null>(null);
  // The menu shows only while the field has the focus.
  const [focused, setFocused] = useState(false);
  const query = disabled || !focused ? null : slashQuery(block.text);
  const nameOf = (type: NewBlockType) => t(`block.type.${type}`);
  const matches =
    query === null ? [] : slashMatches(query, nameOf).filter((type) => offered.includes(type));
  const open = query !== null && closedOn !== block.text;
  const current = Math.min(active, Math.max(matches.length - 1, 0));
  const optionId = (index: number) => `${listId}-${index}`;
  const menu = useRef<HTMLDivElement>(null);
  // The menu opens under the field: it is brought into view (above a phone's save bar).
  useEffect(() => {
    if (open) menu.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);
  // The active option stays in view inside the scrolling list.
  useEffect(() => {
    if (!open) return;
    globalThis.document?.getElementById(optionId(current))?.scrollIntoView?.({ block: 'nearest' });
  }, [open, current]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (matches.length === 0) return;
      const by = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current + by + matches.length) % matches.length);
    } else if (event.key === 'Enter') {
      const type = matches[current];
      if (type === undefined) return;
      event.preventDefault();
      onSlash(type);
    } else if (event.key === 'Escape') {
      // Closes the menu only: the "/" text stays and nothing else hears the key.
      event.preventDefault();
      event.stopPropagation();
      setClosedOn(block.text);
    }
  };

  return (
    <div className="relative">
      <TextAreaField
        label={t('block.text')}
        value={block.text}
        rows={5}
        maxLength={LIMITS.paragraph}
        disabled={disabled}
        error={error}
        counter={`${block.text.length} / ${LIMITS.paragraph}`}
        placeholder={block.hint ?? t('slash.placeholder')}
        data-main=""
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && matches.length > 0 ? optionId(current) : undefined}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(event) => {
          setActive(0);
          set({ ...block, text: event.target.value });
        }}
      />
      {open ? (
        <div
          ref={menu}
          className="absolute inset-x-0 top-full z-20 mt-1 max-w-sm scroll-mb-48 rounded-lg border border-line bg-surface p-1 shadow-lg"
          // The field keeps the focus while a pointer chooses or drags the list's scrollbar.
          onMouseDown={(event) => event.preventDefault()}
        >
          <ul
            id={listId}
            role="listbox"
            aria-label={t('slash.label')}
            className="m-0 max-h-[min(16rem,40vh)] list-none overflow-y-auto p-0"
          >
            {matches.map((type, index) => (
              <li
                key={type}
                id={optionId(index)}
                role="option"
                aria-selected={index === current}
                className={`flex cursor-pointer flex-col rounded-md px-3 py-2 ${
                  index === current ? 'bg-muted' : ''
                }`}
                onClick={() => onSlash(type)}
              >
                <span className="font-medium">{nameOf(type)}</span>
                <span className="text-sm text-fg-muted">{t(`block.about.${type}`)}</span>
              </li>
            ))}
          </ul>
          {matches.length === 0 ? (
            <p className="m-0 px-3 py-2 text-sm text-fg-muted">{t('slash.none')}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
