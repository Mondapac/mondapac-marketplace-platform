'use client';

import { Button, Menu, RadioGroup, Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { PickedList } from '../../shared/picker/picked-list.tsx';
import { SiteCategoryPickerField } from '../../shared/picker/site-category-picker-field.tsx';
import { BannerDialog } from './banner-dialog.tsx';
import { LinkList } from './link-list.tsx';
import { byIds, newColumn, newLink, patchById, type MenuCode } from './menu-document.ts';
import { errorText, nameOf, statusNote, type MenuTools } from './menu-tools.ts';
import type { MenuBanner, MenuColumn, MenuPanel } from './menu-types.ts';

type ColumnsPanel = Extract<MenuPanel, { readonly kind: 'columns' | 'columns-banner' }>;

/** A column's heading: its own title, or the live name of its category. */
export function columnTitle(column: MenuColumn, tools: MenuTools, fallback: string): string {
  const own = column.title?.trim() ?? '';
  if (own !== '') return own;
  return column.kind === 'category' && column.categoryId !== ''
    ? tools.facts.of({ kind: 'category', id: column.categoryId }).name
    : fallback;
}

/**
 * The columns of a panel as cards side by side, in the order buyers get them, with what each one
 * shows. Pressing a card's name opens the column's fields under the cards.
 */
export function ColumnsPanelFields({
  panel,
  max,
  open,
  tools,
  errorAt,
  onOpen,
  onChange,
}: {
  readonly panel: ColumnsPanel;
  readonly max: number;
  readonly open: string | null;
  readonly tools: MenuTools;
  /** The problem at a place inside the panel, such as `columns[0].title`. */
  readonly errorAt: (path: string) => MenuCode | undefined;
  readonly onOpen: (columnId: string | null) => void;
  readonly onChange: (panel: ColumnsPanel) => void;
}) {
  const t = useTranslations('content.mega-menus');
  const box = useRef<HTMLDivElement>(null);
  const [bannerOpen, setBannerOpen] = useState(false);
  const removal = useConfirmRemove();
  const { facts, limits, disabled } = tools;
  const { columns } = panel;
  const setColumns = (next: readonly MenuColumn[]) => onChange({ ...panel, columns: next });
  const titleOf = (column: MenuColumn, index: number) =>
    columnTitle(column, tools, t('columns.unnamed', { n: index + 1 }));
  const at = columns.findIndex((column) => column.id === open);
  const current = columns[at];

  const add = (kind: MenuColumn['kind']) => {
    const column = newColumn(kind);
    setColumns([
      ...columns,
      // Near the menu's limit a new automatic column starts smaller.
      column.kind === 'category'
        ? { ...column, limit: Math.max(1, Math.min(column.limit, tools.room)) }
        : column,
    ]);
    onOpen(column.id);
  };
  const full = columns.length >= max;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div ref={box} role="group" aria-label={t('columns.title')} className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-sm font-medium text-fg">{t('columns.title')}</span>
          <span className="shrink-0 text-sm text-fg-muted">
            {t('count', { count: columns.length, max })}
          </span>
        </div>
        <PickedList
          layout="cards"
          compact
          ordered
          confirmRemoval="publish"
          disabled={disabled}
          emptyFocus={box}
          current={open}
          onOpen={(id) => onOpen(id === open ? null : id)}
          rows={columns.map((column, index) => {
            const status =
              column.kind === 'category' && column.categoryId !== ''
                ? facts.statusOf(column.id, { kind: 'category', id: column.categoryId })
                : null;
            const wrong =
              errorAt(`columns[${index}].title`) !== undefined ||
              errorAt(`columns[${index}].categoryId`) !== undefined;
            const note = wrong ? t('needs-change') : statusNote(t, status);
            return {
              value: column.id,
              label: titleOf(column, index),
              description:
                column.kind === 'category'
                  ? t('columns.automatic', { limit: column.limit })
                  : t('columns.own'),
              ...(note === null ? {} : { note }),
            };
          })}
          detailed
          body={(id) => {
            const column = columns.find((entry) => entry.id === id);
            return column === undefined ? null : <ColumnSummary column={column} tools={tools} />;
          }}
          onChange={(ids) => {
            setColumns(byIds(columns, ids));
            if (open !== null && !ids.includes(open)) onOpen(null);
          }}
        />
        <div className="flex flex-wrap items-center gap-2" data-empty-focus tabIndex={-1}>
          {disabled ? null : (
            <Menu
              label={t('columns.add')}
              text={t('columns.add')}
              align="start"
              items={(['category', 'links'] as const).map((kind) => ({
                id: kind,
                label: t(`columns.add-${kind}`),
                disabled: full || (kind === 'category' && tools.room <= 0),
                ...(full ? { reason: t('columns.full', { max }) } : {}),
                onSelect: () => add(kind),
              }))}
            />
          )}
          {panel.kind === 'columns-banner' && panel.banner === null ? (
            <Button variant="secondary" disabled={disabled} onClick={() => setBannerOpen(true)}>
              {t('banner.add')}
            </Button>
          ) : null}
        </div>
      </div>
      {current === undefined ? null : (
        <ColumnFields
          key={current.id}
          column={current}
          name={titleOf(current, at)}
          tools={tools}
          titleError={errorText(t, errorAt(`columns[${at}].title`), limits.columnTitle)}
          categoryError={errorText(t, errorAt(`columns[${at}].categoryId`), 0)}
          onChange={(next) => setColumns(patchById(columns, current.id, () => next))}
        />
      )}
      {panel.kind === 'columns-banner' && panel.banner !== null ? (
        <BannerSummary
          banner={panel.banner}
          tools={tools}
          onEdit={() => setBannerOpen(true)}
          onRemove={() =>
            removal.ask({
              what: { thing: 'banner' },
              effect: 'publish',
              onConfirm: () => onChange({ ...panel, banner: null }),
            })
          }
        />
      ) : null}
      {removal.dialog}
      {bannerOpen && panel.kind === 'columns-banner' ? (
        <BannerDialog
          banner={panel.banner}
          tools={tools}
          onClose={() => setBannerOpen(false)}
          onApply={(banner) => {
            setBannerOpen(false);
            onChange({ ...panel, banner });
          }}
        />
      ) : null}
    </div>
  );
}

/** What a column shows now, as plain lines inside its card. */
function ColumnSummary({
  column,
  tools,
}: {
  readonly column: MenuColumn;
  readonly tools: MenuTools;
}) {
  const t = useTranslations('content.mega-menus');
  const { facts } = tools;
  if (column.kind === 'category' && facts.categories.state !== 'ready') return null;
  const lines =
    column.kind === 'category'
      ? facts
          .childrenOf(column.categoryId)
          .slice(0, column.limit)
          .map((row) => ({
            id: row.id,
            name: row.name,
            note: null,
          }))
      : column.links.map((link) => ({
          id: link.id,
          name: nameOf(link, facts, ''),
          note: statusNote(t, facts.statusOf(link.id, link.target)),
        }));
  if (lines.length === 0) {
    return (
      <p className="m-0 pb-1 text-sm text-fg-muted">
        {column.kind === 'links'
          ? t('columns.no-links')
          : column.categoryId === ''
            ? t('columns.no-category')
            : t('columns.no-children')}
      </p>
    );
  }
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 pb-1 text-sm text-fg-secondary">
      {lines.map((line) => (
        <li key={line.id} className="break-words">
          <bdi>{line.name}</bdi>
          {line.note === null ? null : <span className="text-fg-muted"> ({line.note})</span>}
        </li>
      ))}
    </ul>
  );
}

function ColumnFields({
  column,
  name,
  tools,
  titleError,
  categoryError,
  onChange,
}: {
  readonly column: MenuColumn;
  readonly name: string;
  readonly tools: MenuTools;
  readonly titleError: string | undefined;
  readonly categoryError: string | undefined;
  readonly onChange: (column: MenuColumn) => void;
}) {
  const t = useTranslations('content.mega-menus');
  const { limits, disabled } = tools;
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  // The fields open under the cards: the focus goes with them.
  useEffect(() => {
    heading.current?.focus();
    heading.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  // What the column held as the other kind, so trying one loses nothing until the page is left.
  const other = useRef<MenuColumn | null>(null);
  const change = (kind: string) => {
    if (kind === column.kind) return;
    const before = other.current;
    other.current = column;
    const fresh = before ?? newColumn(kind === 'links' ? 'links' : 'category');
    onChange({ ...fresh, id: column.id });
  };
  const known =
    column.kind === 'category' && column.categoryId !== ''
      ? tools.facts.of({ kind: 'category', id: column.categoryId })
      : null;
  const most =
    column.kind === 'category'
      ? Math.max(column.limit, Math.min(limits.linksPerColumn, column.limit + tools.room))
      : 0;
  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-4 rounded-md border border-line bg-muted/40 p-4"
    >
      <h3
        ref={heading}
        id={headingId}
        tabIndex={-1}
        className="m-0 text-base font-semibold break-words outline-none"
      >
        {t('columns.edit', { name })}
      </h3>
      <RadioGroup
        legend={t('columns.fill')}
        name={`fill-${column.id}`}
        value={column.kind}
        disabled={disabled}
        options={[
          {
            value: 'category',
            label: t('columns.fill-category'),
            help: t('columns.fill-category-help'),
          },
          { value: 'links', label: t('columns.fill-links'), help: t('columns.fill-links-help') },
        ]}
        onChange={change}
      />
      {column.kind === 'category' ? (
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <SiteCategoryPickerField
            label={t('one.category')}
            categories={tools.facts.categories}
            ids={column.categoryId === '' ? [] : [column.categoryId]}
            max={1}
            ordered={false}
            disabled={disabled}
            error={categoryError}
            onChange={([id]) => onChange({ ...column, categoryId: id ?? '' })}
          />
          <Select
            label={t('columns.limit')}
            value={String(column.limit)}
            disabled={disabled}
            options={Array.from({ length: most }, (_, n) => ({
              value: String(n + 1),
              label: String(n + 1),
            }))}
            onChange={(event) => onChange({ ...column, limit: Number(event.target.value) })}
          />
        </div>
      ) : null}
      <TextField
        label={t('columns.column-title')}
        value={column.title ?? ''}
        autoComplete="off"
        disabled={disabled}
        {...(known?.named === true ? { placeholder: known.name } : {})}
        help={
          column.kind === 'category'
            ? t('columns.title-help', { max: limits.columnTitle })
            : t('max', { max: limits.columnTitle })
        }
        error={titleError}
        onChange={(event) => {
          const title = event.target.value;
          onChange(
            column.kind === 'category'
              ? { ...column, title: title === '' ? null : title }
              : { ...column, title },
          );
        }}
      />
      {column.kind === 'links' ? (
        <LinkList
          heading={t('columns.links')}
          links={column.links}
          max={limits.linksPerColumn}
          tools={tools}
          make={({ target, label }) => newLink(target, label)}
          onChange={(links) => onChange({ ...column, links })}
        />
      ) : null}
    </section>
  );
}

function BannerSummary({
  banner,
  tools,
  onEdit,
  onRemove,
}: {
  readonly banner: MenuBanner;
  readonly tools: MenuTools;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  const t = useTranslations('content.mega-menus');
  const note = statusNote(t, tools.facts.statusOf(banner.id, banner.target));
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-md border border-line p-3">
      <img
        src={tools.pictureUrl(banner.image.ref)}
        alt={banner.image.alt}
        className="h-16 w-24 shrink-0 rounded-md bg-muted object-cover text-xs"
      />
      <div className="min-w-0 flex-1 basis-40 text-sm">
        <p className="m-0 font-medium break-words">
          <bdi>{banner.title}</bdi>
        </p>
        <p className="m-0 break-words text-fg-muted">
          <bdi>{banner.linkLabel}</bdi> · <bdi>{tools.facts.of(banner.target).name}</bdi>
          {note === null ? '' : ` (${note})`}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={tools.disabled} onClick={onEdit}>
          {t('banner.edit')}
        </Button>
        <Button variant="secondary" disabled={tools.disabled} onClick={onRemove}>
          {t('banner.remove')}
        </Button>
      </div>
    </div>
  );
}
