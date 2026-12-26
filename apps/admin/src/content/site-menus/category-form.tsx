'use client';

import { Badge, Button, Card, SwitchRow, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { partsText } from '../../shared/intl.ts';
import { errorText, statusNote, type MenuTools } from '../mega-menus/menu-tools.ts';
import type { MenuCode } from '../mega-menus/menu-document.ts';
import { categoryTarget } from './browse-menu-document.ts';
import type { BrowseCategory } from './site-menu-types.ts';

/**
 * The open category of the Browse menu (design v7, section 7): which category it is and where it
 * stands in the tree, its own label, whether buyers get it, and the buttons that move and remove
 * it. Its subcategories come with it on the site. Nothing is saved before Save draft.
 */
export function CategoryForm({
  entry,
  labelMax,
  tools,
  errorAt,
  first,
  last,
  onChange,
  onMove,
  onRemove,
}: {
  readonly entry: BrowseCategory;
  readonly labelMax: number;
  readonly tools: MenuTools;
  readonly errorAt: (field: 'label' | 'target') => MenuCode | undefined;
  readonly first: boolean;
  readonly last: boolean;
  readonly onChange: (entry: BrowseCategory) => void;
  readonly onMove: (by: -1 | 1) => void;
  readonly onRemove: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('content.site-menus');
  const tm = useTranslations('content.mega-menus');
  const { facts, disabled } = tools;
  const target = categoryTarget(entry);
  const known = facts.of(target);
  const note = statusNote(tm, facts.statusOf(entry.id, target));
  const path = partsText(facts.categories.pathOf(entry.categoryId), locale, ' › ');
  const subcategories = facts.childrenOf(entry.categoryId).length;
  return (
    <Card title={entry.label?.trim() || known.name}>
      <div className="flex min-w-0 flex-col gap-4">
        <div
          role="group"
          aria-label={t('category.title')}
          className="flex min-w-0 flex-col gap-1.5"
        >
          <span className="text-sm font-medium text-fg">{t('category.title')}</span>
          <div className="flex min-h-(--mp-size-control) min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-line bg-muted/40 px-3 py-1.5 text-sm">
            <span className="min-w-0">
              <span className="block break-words">
                <bdi>{known.name}</bdi>
              </span>
              <span className="block text-xs break-words text-fg-muted">
                {path === '' ? t('category.top') : path}
              </span>
            </span>
            {note === null ? null : <Badge tone="attention">{note}</Badge>}
          </div>
          <p className="m-0 text-sm text-fg-muted">
            {note === null
              ? t('category.subcategories', { count: subcategories })
              : t('category.hidden-help')}
          </p>
        </div>
        <TextField
          label={t('item.label')}
          value={entry.label ?? ''}
          autoComplete="off"
          disabled={disabled}
          {...(known.named ? { placeholder: known.name } : {})}
          help={t('category.label-help', { max: labelMax })}
          error={errorText(tm, errorAt('label'), labelMax)}
          onChange={(event) =>
            onChange({ ...entry, label: event.target.value === '' ? null : event.target.value })
          }
        />
        <SwitchRow
          label={t('item.shown')}
          help={t('category.shown-help')}
          checked={entry.shown}
          disabled={disabled}
          onCheckedChange={(shown) => onChange({ ...entry, shown })}
        />
        {disabled ? null : (
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            <Button variant="secondary" disabled={first} onClick={() => onMove(-1)}>
              {t('item.up')}
            </Button>
            <Button variant="secondary" disabled={last} onClick={() => onMove(1)}>
              {t('item.down')}
            </Button>
            <Button variant="destructive" onClick={onRemove}>
              {t('item.remove')}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
