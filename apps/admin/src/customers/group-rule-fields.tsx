'use client';

import { Select, SwitchRow, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ServiceAreaPickerField } from '../shared/picker/service-area-picker-field.tsx';
import {
  SiteCategoryPickerField,
  useSiteCategories,
} from '../shared/picker/site-category-picker-field.tsx';
import {
  CONDITIONS,
  RULE_AREAS_MAX,
  RULE_CATEGORIES_MAX,
  RULE_DAYS_MAX,
  RULE_ORDERS_MAX,
  RULE_RECENT_ORDERS_MAX,
  STARTING_POINTS,
  formOfStart,
  type Condition,
  type RuleErrors,
  type RuleField,
  type RuleForm,
  type StartingPoint,
} from './group-rule.ts';

type NumberField = Exclude<RuleField, 'on' | 'areaCodes' | 'categoryIds'>;

/** The range each number may have, as the API checks it. */
const RANGE: Readonly<Record<NumberField, readonly [number, number]>> = {
  ordersMin: [1, RULE_ORDERS_MAX],
  ordersMax: [0, RULE_ORDERS_MAX],
  recentMin: [1, RULE_RECENT_ORDERS_MAX],
  recentDays: [1, RULE_DAYS_MAX],
  olderThanDays: [1, RULE_DAYS_MAX],
  withinDays: [1, RULE_DAYS_MAX],
  areaDays: [1, RULE_DAYS_MAX],
  categoryDays: [1, RULE_DAYS_MAX],
};

/**
 * The conditions of a group: a starting point that fills them in (for a new group), then each
 * condition with its own switch. A customer is in the group while every switched-on condition
 * holds. The areas need the key of the sellers' areas; without it a saved choice stays as it is.
 */
export function GroupRuleFields({
  form,
  errors,
  start,
  canReadAreas,
  disabled,
  onChange,
}: {
  readonly form: RuleForm;
  /** Shown only after a refused save. */
  readonly errors: RuleErrors;
  /** The starting point last chosen ('' for none); null for a saved group, which has none. */
  readonly start: { readonly value: string; readonly onChange: (value: string) => void } | null;
  readonly canReadAreas: boolean;
  readonly disabled: boolean;
  readonly onChange: (form: RuleForm) => void;
}) {
  const t = useTranslations('customers.groups.rule');
  const categories = useSiteCategories();
  const chosen: StartingPoint | undefined = STARTING_POINTS.find((each) => each === start?.value);

  const problem = (field: RuleField, range?: readonly [number, number]) => {
    const code = errors[field];
    return code === undefined
      ? undefined
      : t(`error.${code}`, { min: range?.[0] ?? 0, max: range?.[1] ?? 0 });
  };
  const number = (field: NumberField) => (
    <TextField
      label={t(`field.${field}`)}
      inputMode="numeric"
      autoComplete="off"
      maxLength={6}
      disabled={disabled}
      value={form[field]}
      error={problem(field, RANGE[field])}
      onChange={(event) => onChange({ ...form, [field]: event.target.value })}
    />
  );
  const pair = (first: ReactNode, second: ReactNode) => (
    <div className="grid gap-3 sm:grid-cols-2">
      {first}
      {second}
    </div>
  );
  const body: Readonly<Record<Condition, () => ReactNode>> = {
    orders: () => pair(number('ordersMin'), number('ordersMax')),
    recentOrders: () => pair(number('recentMin'), number('recentDays')),
    lastOrder: () => pair(number('olderThanDays'), number('withinDays')),
    areas: () => (
      <>
        {canReadAreas ? (
          <ServiceAreaPickerField
            label={t('field.areaCodes')}
            help={t('areas-help')}
            error={problem('areaCodes')}
            ids={form.areaCodes}
            max={RULE_AREAS_MAX}
            ordered={false}
            disabled={disabled}
            onChange={(areaCodes) => onChange({ ...form, areaCodes })}
          />
        ) : (
          <p className="text-sm text-fg-muted">
            {t('areas-no-access', { count: form.areaCodes.length })}
          </p>
        )}
        {number('areaDays')}
      </>
    ),
    categories: () => (
      <>
        <SiteCategoryPickerField
          categories={categories}
          label={t('field.categoryIds')}
          help={t('categories-help')}
          error={problem('categoryIds')}
          ids={form.categoryIds}
          max={RULE_CATEGORIES_MAX}
          ordered={false}
          disabled={disabled}
          onChange={(categoryIds) => onChange({ ...form, categoryIds })}
        />
        {number('categoryDays')}
      </>
    ),
  };

  return (
    <>
      {start !== null ? (
        <Select
          label={t('start')}
          help={
            chosen === undefined
              ? t('start-help')
              : `${t(`start-option-help.${chosen}`)} ${t('start-help')}`
          }
          value={start.value}
          placeholder={t('start-placeholder')}
          disabled={disabled}
          options={STARTING_POINTS.filter((point) => canReadAreas || point !== 'region').map(
            (point) => ({ value: point, label: t(`start-option.${point}`) }),
          )}
          onChange={(event) => {
            start.onChange(event.target.value);
            const point = STARTING_POINTS.find((each) => each === event.target.value);
            if (point !== undefined) onChange(formOfStart(point));
          }}
        />
      ) : null}
      <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
        <legend className="mb-1 text-sm font-medium text-fg">{t('legend')}</legend>
        <p className="text-sm text-fg-muted">{t('help')}</p>
        {errors.on === undefined ? null : (
          <p role="alert" tabIndex={-1} data-rule-error className="text-sm text-critical-fg">
            {t('error.none-on')}
          </p>
        )}
        {CONDITIONS.filter(
          (condition) =>
            condition !== 'areas' || canReadAreas || form.on.areas || form.areaCodes.length > 0,
        ).map((condition) => (
          <div
            key={condition}
            role="group"
            aria-label={t(`condition.${condition}`)}
            className="flex min-w-0 flex-col gap-3 border-t border-line pt-3"
          >
            <SwitchRow
              label={t(`condition.${condition}`)}
              checked={form.on[condition]}
              disabled={disabled}
              onCheckedChange={(on) => onChange({ ...form, on: { ...form.on, [condition]: on } })}
            />
            {form.on[condition] ? body[condition]() : null}
          </div>
        ))}
      </fieldset>
    </>
  );
}
