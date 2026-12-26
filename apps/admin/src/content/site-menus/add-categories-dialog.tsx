'use client';

import { Button, Dialog, type SearchSelectOption } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { partsText } from '../../shared/intl.ts';
import { PickerField } from '../../shared/picker/picker-field.tsx';
import type { SiteCategories } from '../../shared/picker/site-category-picker-field.tsx';
import { shortId } from '../../shared/short-id.ts';

/**
 * Add categories (design v7, section 7): a search of the buyer site's whole tree by name, each
 * category with the path above it, several ticked at once. Any level can be chosen; one already in
 * the menu is not offered again, and no more than the menu still takes.
 */
export function AddCategoriesDialog({
  categories,
  taken,
  room,
  onAdd,
  onClose,
}: {
  readonly categories: SiteCategories;
  /** The category ids already in the menu. */
  readonly taken: ReadonlySet<string>;
  readonly room: number;
  readonly onAdd: (categoryIds: readonly string[]) => void;
  readonly onClose: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('content.site-menus.add-categories');
  const tp = useTranslations('picker');
  const [ids, setIds] = useState<readonly string[]>([]);
  const options = useMemo(
    () =>
      categories.rows.map((row): SearchSelectOption => {
        const path = categories.pathOf(row.id);
        return {
          value: row.id,
          label: row.name,
          ...(path.length > 0 ? { description: partsText(path, locale, ' › ') } : {}),
          ...(row.inMenu ? {} : { note: tp('not-shown') }),
        };
      }),
    [categories, tp],
  );
  const known = useMemo(() => new Map(options.map((option) => [option.value, option])), [options]);
  const offered = useMemo(
    () => options.filter((option) => !taken.has(option.value)),
    [options, taken],
  );
  return (
    <Dialog
      open
      size="form"
      title={t('title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button disabled={ids.length === 0} onClick={() => onAdd(ids)}>
            {t('confirm', { count: ids.length })}
          </Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-3">
        <p className="m-0 text-sm text-fg-muted">{t('help', { max: room })}</p>
        <PickerField
          kind="category"
          label={t('label')}
          ids={ids}
          max={Math.max(room, 1)}
          ordered
          disabled={room === 0}
          source={{
            optionOf: (id) =>
              known.get(id) ?? { value: id, label: tp('category.unnamed', { id: shortId(id) }) },
            offered,
            loading: categories.state === 'loading',
            failed:
              categories.state === 'failed'
                ? { text: tp('category.failed'), onRetry: categories.retry }
                : undefined,
          }}
          onChange={(next) => setIds(next)}
        />
      </div>
    </Dialog>
  );
}
