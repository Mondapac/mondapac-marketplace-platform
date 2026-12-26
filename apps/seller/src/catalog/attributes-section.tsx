'use client';

import { Card, CheckboxRow, Select, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import {
  attributeProblem,
  isMeasureInput,
  measureProblem,
  pickLabel,
  type AttributeInput,
  type AttributeInputs,
} from './draft-content.ts';
import { BrandField } from './brand-field.tsx';
import { OwnBrandProposal } from './own-brand-proposal.tsx';
import { SuggestValue } from './suggest-value.tsx';
import type {
  DraftSaved,
  FormField,
  FormUnit,
  ListValueSuggestion,
  ValueSuggestion,
} from './types.ts';

/**
 * Lists no seller can add a value to: the country of origin is the ISO country list (core group
 * phase 3), so it offers no "Suggest a value" (review R1 on PR 1833).
 */
const CLOSED_LISTS: ReadonlySet<string> = new Set(['country-of-origin']);

/** The attribute that names the product's brand: a picker of the brand list (brands v2 phase 4). */
export const BRAND_ATTRIBUTE = 'brand';

const INPUT_TYPE: Readonly<Record<string, string>> = {
  integer: 'text',
  decimal: 'text',
  date: 'date',
};

/** The attribute fields of the product's family, one input each by data type. */
export function AttributesSection({
  fields,
  units,
  inputs,
  locales,
  defaultLocale,
  refused,
  onChange,
  productId,
  csrfToken,
  proposals = true,
  suggestions,
  onSuggested,
  matched = [],
  ownBrand = null,
}: {
  readonly fields: readonly FormField[];
  /** The Market's units with their labels; a measure field names the ones it offers by code. */
  readonly units: readonly FormUnit[];
  readonly inputs: AttributeInputs;
  readonly locales: readonly string[];
  readonly defaultLocale: string;
  readonly refused: DraftSaved['refusedFields'];
  readonly onChange: (code: string, value: AttributeInput | undefined) => void;
  readonly productId: string;
  readonly csrfToken: string;
  /** False for a seller waiting for approval: it can't ask for a new value or an own brand yet. */
  readonly proposals?: boolean;
  readonly suggestions: readonly ValueSuggestion[];
  readonly onSuggested: () => void;
  /** List values offered for stored texts (core group phase 3): a hint while one is chosen. */
  readonly matched?: readonly ListValueSuggestion[];
  /** The product's "own brand" flag (brands v2 phase 4); null: no switch under the Brand field. */
  readonly ownBrand?: boolean | null;
}) {
  const t = useTranslations();
  // Names of fields and options are for the reader; what is typed belongs to a content locale.
  const reader = useLocale();
  if (fields.length === 0) return null;
  const refusedAt = (code: string, locale: string): boolean =>
    refused.some((item) => item.ref === code && (item.locale === locale || item.locale === ''));

  /** Shown under a select while the value offered for its old text is the one chosen. */
  function matchedHint(code: string, current: unknown) {
    const empty = current === undefined || current === '';
    const offered = matched.find(
      (item) => item.code === code && (item.value === null ? empty : item.value === current),
    );
    if (offered === undefined) return null;
    return (
      <p className="text-sm text-fg-muted">
        {offered.value === null
          ? t('catalog.edit.attribute.unmatched', { from: offered.from })
          : t('catalog.edit.attribute.matched', { from: offered.from })}
      </p>
    );
  }

  function text(field: FormField, locale: string | null) {
    const label = pickLabel(field.names, reader, field.code);
    const current = inputs[field.code];
    const value =
      locale === null
        ? typeof current === 'string'
          ? current
          : ''
        : typeof current === 'object' && !Array.isArray(current)
          ? ((current as Record<string, string>)[locale] ?? '')
          : '';
    const problem = locale === null ? attributeProblem(field, value) : null;
    const flagged = refusedAt(field.code, locale ?? defaultLocale);
    return (
      <TextField
        key={`${field.code}.${locale ?? ''}`}
        name={`attribute.${field.code}${locale === null ? '' : `.${locale}`}`}
        label={locale === null ? label : `${label} (${locale})`}
        type={INPUT_TYPE[field.dataType] ?? 'text'}
        {...(field.required && (locale === null || locale === defaultLocale)
          ? {}
          : { optionalLabel: t('catalog.create.optional') })}
        value={value}
        error={
          flagged
            ? t('catalog.edit.refused-field')
            : problem === null
              ? undefined
              : t(`catalog.edit.attribute.problem.${problem}`, {
                  length: field.bounds.maxLength ?? 0,
                })
        }
        onChange={(event) => {
          if (locale === null) onChange(field.code, event.target.value);
          else {
            const map = typeof current === 'object' && !Array.isArray(current) ? current : {};
            onChange(field.code, {
              ...(map as Record<string, string>),
              [locale]: event.target.value,
            });
          }
        }}
      />
    );
  }

  /** The Brand field: one of the brand list or any text (brands v2 phase 4). */
  function brand(field: FormField) {
    const current = inputs[field.code];
    const value = typeof current === 'string' ? current : '';
    const problem = attributeProblem(field, value);
    return (
      <div key={field.code} className="flex flex-col gap-4">
        <BrandField
          name={`attribute.${field.code}`}
          label={pickLabel(field.names, reader, field.code)}
          value={value}
          {...(field.required ? {} : { optionalLabel: t('catalog.create.optional') })}
          {...(field.bounds.maxLength === undefined ? {} : { maxLength: field.bounds.maxLength })}
          error={
            refusedAt(field.code, defaultLocale)
              ? t('catalog.edit.refused-field')
              : problem === null
                ? undefined
                : t(`catalog.edit.attribute.problem.${problem}`, {
                    length: field.bounds.maxLength ?? 0,
                  })
          }
          onChange={(text) => onChange(field.code, text)}
        />
        {proposals ? (
          <OwnBrandProposal
            productId={productId}
            csrfToken={csrfToken}
            ownBrand={ownBrand}
            brandText={value}
          />
        ) : null}
      </div>
    );
  }

  /** A number typed in the unit picked beside it; saved in base units (draft-content). */
  function measure(field: FormField) {
    const label = pickLabel(field.names, reader, field.code);
    const settings = field.measure;
    if (settings === undefined) return null;
    const current = inputs[field.code];
    const input = isMeasureInput(current) ? current : { amount: '', unit: settings.defaultUnit };
    const problem = measureProblem(field, input);
    const unitOptions = settings.units.map((code) => ({
      value: code,
      label: pickLabel(units.find((unit) => unit.code === code)?.labels ?? {}, reader, code),
    }));
    return (
      <div key={field.code} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
        <TextField
          name={`attribute.${field.code}`}
          label={label}
          type="text"
          inputMode="decimal"
          dir="ltr"
          {...(field.required ? {} : { optionalLabel: t('catalog.create.optional') })}
          value={input.amount}
          error={
            refusedAt(field.code, defaultLocale)
              ? t('catalog.edit.refused-field')
              : problem === null
                ? undefined
                : t(`catalog.edit.attribute.problem.${problem}`, { places: settings.decimals })
          }
          onChange={(event) =>
            onChange(field.code, { amount: event.target.value, unit: input.unit })
          }
        />
        <Select
          name={`attribute.${field.code}.unit`}
          label={t('catalog.edit.attribute.unit')}
          options={unitOptions}
          value={input.unit}
          onChange={(event) =>
            onChange(field.code, { amount: input.amount, unit: event.target.value })
          }
        />
      </div>
    );
  }

  const suggest = (code: string) =>
    proposals ? (
      <SuggestValue
        productId={productId}
        attributeCode={code}
        suggestions={suggestions}
        csrfToken={csrfToken}
        onSuggested={onSuggested}
      />
    ) : null;

  function one(field: FormField) {
    const label = pickLabel(field.names, reader, field.code);
    const current = inputs[field.code];
    const options = field.options.map((option) => ({
      value: option.code,
      label: pickLabel(option.labels, reader, option.code),
    }));
    switch (field.dataType) {
      case 'measure':
        return measure(field);
      case 'boolean':
        return (
          <Select
            key={field.code}
            name={`attribute.${field.code}`}
            label={label}
            placeholder={t('catalog.edit.attribute.unset')}
            options={[
              { value: 'yes', label: t('catalog.edit.attribute.yes') },
              { value: 'no', label: t('catalog.edit.attribute.no') },
            ]}
            value={current === true ? 'yes' : current === false ? 'no' : ''}
            onChange={(event) =>
              onChange(
                field.code,
                event.target.value === '' ? undefined : event.target.value === 'yes',
              )
            }
          />
        );
      case 'select':
        return (
          <div key={field.code} className="flex flex-col gap-2">
            <Select
              name={`attribute.${field.code}`}
              label={label}
              placeholder={t('catalog.edit.attribute.unset')}
              options={options}
              value={typeof current === 'string' ? current : ''}
              onChange={(event) =>
                onChange(field.code, event.target.value === '' ? undefined : event.target.value)
              }
            />
            {matchedHint(field.code, current)}
            {CLOSED_LISTS.has(field.code) ? null : suggest(field.code)}
          </div>
        );
      case 'multi-select': {
        const chosen = Array.isArray(current) ? (current as readonly string[]) : [];
        return (
          <fieldset key={field.code} className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-fg">{label}</legend>
            {options.map((option) => (
              <CheckboxRow
                key={option.value}
                name={`attribute.${field.code}.${option.value}`}
                label={option.label}
                checked={chosen.includes(option.value)}
                onChange={(event) =>
                  onChange(
                    field.code,
                    event.target.checked
                      ? [...chosen, option.value]
                      : chosen.filter((code) => code !== option.value),
                  )
                }
              />
            ))}
            {suggest(field.code)}
          </fieldset>
        );
      }
      default:
        if (field.code === BRAND_ATTRIBUTE && field.dataType === 'text' && !field.localizable) {
          return brand(field);
        }
        if (field.localizable && (field.dataType === 'text' || field.dataType === 'long-text')) {
          return (
            <div key={field.code} className="flex flex-col gap-3">
              {locales.map((locale) => text(field, locale))}
            </div>
          );
        }
        return text(field, null);
    }
  }

  return <Card title={t('catalog.edit.attributes')}>{fields.map(one)}</Card>;
}
