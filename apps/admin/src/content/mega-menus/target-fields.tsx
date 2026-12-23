'use client';

import { SegmentedControl, SwitchRow, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { PagePickerField, type LinkPage } from '../../shared/picker/page-picker-field.tsx';
import type { PickerReads } from '../../shared/picker/picker-lookup.ts';
import { ProductPickerField } from '../../shared/picker/product-picker-field.tsx';
import {
  SiteCategoryPickerField,
  type SiteCategories,
} from '../../shared/picker/site-category-picker-field.tsx';
import { ITEM_TYPES, type MenuItemType } from './menu-types.ts';

/** The four things an entry of a menu may be; the same choice everywhere in the menu. */
export function ItemTypeControl({
  value,
  onChange,
}: {
  readonly value: MenuItemType;
  readonly onChange: (type: MenuItemType) => void;
}) {
  const t = useTranslations('content.mega-menus');
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-sm font-medium text-fg">{t('item-type')}</span>
      <SegmentedControl
        label={t('item-type')}
        value={value}
        className="w-full [&>*]:flex-1 [&>*]:px-1.5"
        options={ITEM_TYPES.map((type) => ({ value: type, label: t(`type.${type}`) }))}
        onChange={(next) => onChange(next as MenuItemType)}
      />
    </div>
  );
}

/** The dropdown of one type: products, categories or pages, one (`max` 1) or several. */
export function TargetPicker({
  type,
  ids,
  max,
  error,
  categories,
  pages,
  onChange,
}: {
  readonly type: 'page' | 'category' | 'product';
  readonly ids: readonly string[];
  readonly max: number;
  readonly error?: string | undefined;
  readonly categories: SiteCategories;
  /** The page list of the editor's own route (the left menu's needs its edit key); a constant. */
  readonly pages?: PickerReads<LinkPage> | undefined;
  readonly onChange: (ids: string[]) => void;
}) {
  const t = useTranslations('content.mega-menus');
  const shared = {
    label: t(max === 1 ? `one.${type}` : `many.${type}`),
    ids,
    max,
    ordered: true,
    disabled: false,
    error,
    onChange,
  };
  if (type === 'product') return <ProductPickerField {...shared} />;
  if (type === 'page') {
    return <PagePickerField {...shared} {...(pages === undefined ? {} : { reads: pages })} />;
  }
  return <SiteCategoryPickerField {...shared} categories={categories} />;
}

/** The address of a custom link and whether it opens a new tab. */
export function AddressFields({
  address,
  newTab,
  error,
  optional = false,
  onChange,
}: {
  readonly address: string;
  readonly newTab: boolean;
  readonly error?: string | undefined;
  /** A bar item may only open a panel. */
  readonly optional?: boolean;
  readonly onChange: (next: { readonly address: string; readonly newTab: boolean }) => void;
}) {
  const t = useTranslations('content.mega-menus');
  return (
    <>
      <TextField
        label={t('link.address')}
        value={address}
        autoComplete="off"
        inputMode="url"
        dir="ltr"
        help={optional ? t('link.address-help-optional') : t('link.address-help')}
        error={error}
        onChange={(event) => onChange({ address: event.target.value, newTab })}
      />
      <SwitchRow
        label={t('link.new-tab')}
        checked={newTab}
        onCheckedChange={(next) => onChange({ address, newTab: next })}
      />
    </>
  );
}
