'use client';

import { Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { ShowcaseBrandField } from '../../content/showcases/showcase-brand-field.tsx';
import { CollectionPickerField } from '../../shared/picker/collection-picker-field.tsx';
import type { PickerFieldProps } from '../../shared/picker/picker-field.tsx';
import { ProductPickerField } from '../../shared/picker/product-picker-field.tsx';
import {
  SiteCategoryPickerField,
  useSiteCategories,
} from '../../shared/picker/site-category-picker-field.tsx';
import { GOODS_FIELDS, type GoodsKind } from '../types.ts';
import {
  MAX_GOODS,
  goodsChoices,
  type FormField,
  type GoodsChoice,
  type PromotionForm,
} from './promotion-form.ts';

/** Which lists of goods the admin's own keys can read. The category tree is public. */
export interface GoodsGates {
  readonly products: boolean;
  readonly brands: boolean;
  readonly collections: boolean;
}

/**
 * What the promotion takes money off: any product, or chosen products, categories, brands or
 * collections, one kind at a time. A kind whose list the admin may not read is not offered; one a
 * saved promotion already has stays, as a count.
 */
export function GoodsField({
  form,
  gates,
  disabled,
  errorOf,
  onChange,
}: {
  readonly form: PromotionForm;
  readonly gates: GoodsGates;
  readonly disabled: boolean;
  readonly errorOf: (field: FormField) => string | undefined;
  readonly onChange: (patch: Partial<PromotionForm>) => void;
}) {
  const t = useTranslations('promotions.form.goods');
  const { goods } = form;
  const gift = form.type === 'GIFT_WITH_PURCHASE';
  const readable: Readonly<Record<GoodsChoice, boolean>> = {
    ALL: true,
    PRODUCT: gates.products,
    CATEGORY: true,
    BRAND: gates.brands,
    COLLECTION: gates.collections,
  };
  const choices = goodsChoices(form.type).filter((choice) => readable[choice] || choice === goods);
  return (
    <>
      <Select
        label={t(gift ? 'label-gift' : 'label')}
        value={goods}
        disabled={disabled}
        options={choices.map((value) => ({ value, label: t(`option.${value}`) }))}
        onChange={(event) => onChange({ goods: event.target.value as GoodsChoice })}
      />
      {goods === 'ALL' ? null : readable[goods] ? (
        <GoodsPicker
          // Each kind has its own list to read.
          key={goods}
          kind={goods}
          label={t(`option.${goods}`)}
          help={gift && goods === 'PRODUCT' ? t('help-gift') : t(`help.${goods}`)}
          error={errorOf(GOODS_FIELDS[goods])}
          ids={form[GOODS_FIELDS[goods]]}
          max={MAX_GOODS[goods]}
          ordered={false}
          disabled={disabled}
          onChange={(ids) => onChange({ [GOODS_FIELDS[goods]]: ids })}
        />
      ) : (
        <>
          <p className="text-sm text-fg-muted">
            {t(`no-access.${goods}`, { count: form[GOODS_FIELDS[goods]].length })}
          </p>
          {errorOf(GOODS_FIELDS[goods]) === undefined ? null : (
            <p className="text-sm text-critical-fg">{errorOf(GOODS_FIELDS[goods])}</p>
          )}
        </>
      )}
    </>
  );
}

function GoodsPicker({
  kind,
  ...field
}: Omit<PickerFieldProps, 'kind' | 'source'> & { readonly kind: GoodsKind }) {
  switch (kind) {
    case 'PRODUCT':
      return <ProductPickerField {...field} />;
    case 'CATEGORY':
      return <CategoryGoodsPicker {...field} />;
    case 'BRAND':
      return <ShowcaseBrandField {...field} counts />;
    case 'COLLECTION':
      return <CollectionPickerField {...field} />;
  }
}

function CategoryGoodsPicker(field: Omit<PickerFieldProps, 'kind' | 'source'>) {
  return <SiteCategoryPickerField {...field} categories={useSiteCategories()} />;
}
