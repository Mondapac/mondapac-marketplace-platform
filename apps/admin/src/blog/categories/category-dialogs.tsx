'use client';

import { Banner, Button, ConfirmAction, Dialog, RadioGroup, Select } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { listText, partsText } from '../../shared/intl.ts';
import { hasChildren, levelOf, type BlogCategory } from './category-model.ts';

const TOP = 'top';

/**
 * Move under…: the keyboard and phone way to change a category's level. The choices are the top
 * categories and "Top level"; a category with subcategories can only stay at the top level.
 */
export function MoveUnderDialog({
  category,
  categories,
  nameOf,
  pending,
  error,
  onMove,
  onClose,
}: {
  readonly category: BlogCategory;
  readonly categories: readonly BlogCategory[];
  readonly nameOf: (category: BlogCategory) => string;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onMove: (parentId: string | null) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('blog.categories');
  const [value, setValue] = useState(category.parentId ?? TOP);
  const locked = hasChildren(categories, category.id);
  const options = [
    { value: TOP, label: t('move-under.top-level') },
    ...levelOf(categories, null)
      .filter((top) => top.id !== category.id)
      .map((top) => ({
        value: top.id,
        label: nameOf(top),
        disabled: locked,
      })),
  ];
  const current = category.parentId ?? TOP;
  return (
    <Dialog
      open
      title={t('move-under.title', { name: nameOf(category) })}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            loading={pending}
            disabled={value === current}
            onClick={() => onMove(value === TOP ? null : value)}
          >
            {t('move-under.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {locked ? <Banner tone="info">{t('move-under.locked')}</Banner> : null}
        <RadioGroup
          legend={t('move-under.legend')}
          name="move-under"
          value={value}
          options={options}
          onChange={setValue}
          disabled={pending}
        />
        {error === null ? null : <Banner tone="critical">{error}</Banner>}
      </div>
    </Dialog>
  );
}

/**
 * Merge into…: the category becomes "merged into" the chosen one. Its live posts show under the
 * target, its address redirects there, and drafts take the target at their next save. The target
 * is an active category that is not the category itself or one of its subcategories.
 */
export function MergeDialog({
  category,
  categories,
  nameOf,
  pending,
  error,
  onMerge,
  onClose,
}: {
  readonly category: BlogCategory;
  readonly categories: readonly BlogCategory[];
  readonly nameOf: (category: BlogCategory) => string;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onMerge: (targetId: string) => void;
  readonly onClose: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('blog.categories');
  const [target, setTarget] = useState('');
  const subs = levelOf(categories, category.id);
  const options = categories
    .filter(
      (each) =>
        each.state === 'active' &&
        each.id !== category.id &&
        each.parentId !== category.id &&
        // A category with subcategories moves them under the target: the target must be top level.
        (subs.length === 0 || each.parentId === null),
    )
    .map((each) => {
      const parent = each.parentId === null ? null : categories.find((p) => p.id === each.parentId);
      return {
        value: each.id,
        label:
          parent === undefined || parent === null
            ? nameOf(each)
            : partsText([nameOf(parent), nameOf(each)], locale, ' › '),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
  const name = nameOf(category);
  return (
    <Dialog
      open
      title={t('merge.title', { name })}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            variant="destructive-solid"
            loading={pending}
            disabled={target === ''}
            onClick={() => onMerge(target)}
          >
            {t('merge.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="m-0">
          {t('merge.body', { live: category.counts.live, all: category.counts.all })}
        </p>
        <p className="m-0 text-sm text-fg-muted">{t('merge.kept')}</p>
        {subs.length > 0 ? (
          <Banner tone="attention">
            {t('merge.subcategories', {
              n: subs.length,
              names: listText(
                subs.map((sub) => nameOf(sub)),
                locale,
              ),
            })}
          </Banner>
        ) : null}
        <Select
          label={t('merge.target')}
          placeholder={t('merge.target-placeholder')}
          value={target}
          options={options}
          disabled={pending}
          onChange={(event) => setTarget(event.target.value)}
        />
        <p className="m-0 text-sm text-fg-muted">{t('merge.undo-note')}</p>
        {error === null ? null : <Banner tone="critical">{error}</Banner>}
      </div>
    </Dialog>
  );
}

/** Archive: refused with the list of subcategories while it has any. */
export function ArchiveDialog({
  category,
  categories,
  nameOf,
  pending,
  error,
  onArchive,
  onClose,
}: {
  readonly category: BlogCategory;
  readonly categories: readonly BlogCategory[];
  readonly nameOf: (category: BlogCategory) => string;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onArchive: () => void;
  readonly onClose: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('blog.categories');
  const subs = levelOf(categories, category.id);
  return (
    <ConfirmAction
      open
      level={2}
      title={t('archive.title', { name: nameOf(category) })}
      body={
        <div className="flex flex-col gap-2">
          <p className="m-0">{t('archive.body', { all: category.counts.all })}</p>
          {subs.length > 0 ? (
            <Banner tone="attention">
              {t('archive.subcategories', {
                n: subs.length,
                names: listText(
                  subs.map((sub) => nameOf(sub)),
                  locale,
                ),
              })}
            </Banner>
          ) : null}
        </div>
      }
      rowName={nameOf(category)}
      confirmLabel={t('archive.confirm')}
      cancelLabel={t('cancel')}
      pending={pending}
      confirmDisabled={subs.length > 0}
      error={error}
      onConfirm={onArchive}
      onCancel={onClose}
    />
  );
}

/** Undo merge: only the pointer goes; drafts saved meanwhile stay on the target. */
export function UnmergeDialog({
  category,
  targetName,
  nameOf,
  pending,
  error,
  onUnmerge,
  onClose,
}: {
  readonly category: BlogCategory;
  readonly targetName: string;
  readonly nameOf: (category: BlogCategory) => string;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onUnmerge: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('blog.categories');
  return (
    <ConfirmAction
      open
      level={2}
      title={t('unmerge.title', { name: nameOf(category) })}
      body={
        <p className="m-0">{t('unmerge.body', { name: nameOf(category), target: targetName })}</p>
      }
      rowName={nameOf(category)}
      confirmLabel={t('unmerge.confirm')}
      cancelLabel={t('cancel')}
      pending={pending}
      error={error}
      onConfirm={onUnmerge}
      onCancel={onClose}
    />
  );
}

/** Delete: only a category that no version names; the name is typed to confirm. */
export function DeleteDialog({
  category,
  nameOf,
  pending,
  error,
  onDelete,
  onClose,
}: {
  readonly category: BlogCategory;
  readonly nameOf: (category: BlogCategory) => string;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('blog.categories');
  return (
    <ConfirmAction
      open
      level={3}
      title={t('delete.title', { name: nameOf(category) })}
      body={<p className="m-0">{t('delete.body')}</p>}
      rowName={nameOf(category)}
      typeLabel={t('delete.type')}
      confirmLabel={t('delete.confirm')}
      cancelLabel={t('cancel')}
      pending={pending}
      error={error}
      onConfirm={onDelete}
      onCancel={onClose}
    />
  );
}
