'use client';

import { SegmentedControl } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { PagePickerField } from '../../shared/picker/page-picker-field.tsx';
import type { PickerFieldProps } from '../../shared/picker/picker-field.tsx';
import { ProductPickerField } from '../../shared/picker/product-picker-field.tsx';
import { SiteCategoryPickerField } from '../../shared/picker/site-category-picker-field.tsx';
import { StorePickerField } from '../../shared/picker/store-picker-field.tsx';
import { pickOf, targetOfPick } from '../mega-menus/menu-document.ts';
import type { MenuTarget } from '../mega-menus/menu-types.ts';
import { ShowcaseBrandField } from '../showcases/showcase-brand-field.tsx';
import type { SliderTools } from './slider-tools.ts';
import type { SlideTarget } from './slider-types.ts';

const TYPES = ['none', 'page', 'category', 'product', 'seller', 'brand'] as const;
type TargetType = (typeof TYPES)[number];

const typeOf = (target: SlideTarget | null): TargetType => {
  if (target === null) return 'none';
  return target.kind === 'site-page' ||
    target.kind === 'info-page' ||
    target.kind === 'landing-page'
    ? 'page'
    : target.kind;
};
const pickedOf = (target: SlideTarget | null): string | null =>
  target?.kind === 'seller' || target?.kind === 'brand'
    ? target.id
    : pickOf(target as MenuTarget | null);

/**
 * What a slide opens: a page, category, product, store or brand of this site, picked by name with
 * the pickers of the mega menus and showcases. There is no outside link (owner, 23 October 2026).
 */
export function SlideTargetFields({
  target,
  error,
  tools,
  onChange,
  title,
  noneHelp,
}: {
  readonly target: SlideTarget | null;
  readonly error: string | undefined;
  readonly tools: SliderTools;
  readonly onChange: (target: SlideTarget | null) => void;
  /** The field's own name and help without a link, when it is not a slide's (See all). */
  readonly title?: string;
  readonly noneHelp?: string;
}) {
  const t = useTranslations('content.sliders.opens');
  const [type, setType] = useState<TargetType>(typeOf(target));
  const id = pickedOf(target);
  const offered = TYPES.filter(
    (kind) =>
      kind === type ||
      ((kind !== 'seller' || tools.canPickStores) && (kind !== 'brand' || tools.canPickBrands)),
  );
  const field = {
    label: type === 'none' ? '' : t(`one.${type}`),
    ids: id === null ? [] : [id],
    max: 1,
    ordered: false,
    disabled: tools.disabled,
    error,
    onChange: ([next]: string[]) => {
      if (type === 'none') return;
      onChange(
        next === undefined
          ? null
          : type === 'seller' || type === 'brand'
            ? { kind: type, id: next }
            : (targetOfPick(type, next) as SlideTarget),
      );
    },
  } satisfies Omit<PickerFieldProps, 'kind' | 'source'>;

  return (
    <div data-field="target" tabIndex={-1} className="flex min-w-0 flex-col gap-3 outline-none">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-medium text-fg">{title ?? t('title')}</span>
        <SegmentedControl
          label={title ?? t('title')}
          value={type}
          disabled={tools.disabled}
          className="w-full flex-wrap [&>*]:flex-1 [&>*]:px-1.5"
          options={offered.map((kind) => ({ value: kind, label: t(`type.${kind}`) }))}
          onChange={(next) => {
            // Another kind starts empty: the slide opens what this field shows, nothing else.
            setType(next as TargetType);
            onChange(null);
          }}
        />
      </div>
      {type === 'none' ? (
        <>
          <p className="m-0 text-sm text-fg-muted">{noneHelp ?? t('none-help')}</p>
          {error === undefined ? null : (
            <p role="alert" className="m-0 text-sm text-critical-fg">
              {error}
            </p>
          )}
        </>
      ) : type === 'page' ? (
        <PagePickerField {...field} />
      ) : type === 'category' ? (
        <SiteCategoryPickerField {...field} categories={tools.facts.categories} />
      ) : type === 'product' ? (
        <ProductPickerField {...field} />
      ) : type === 'seller' ? (
        <StorePickerField {...field} csrfToken={tools.csrfToken} />
      ) : (
        <ShowcaseBrandField {...field} />
      )}
    </div>
  );
}
