'use client';

import { useEffect, useId, useState, type ReactNode } from 'react';
import { Banner } from '../form/banner.tsx';
import { Button } from '../form/button.tsx';
import { Card } from '../form/card.tsx';
import { CheckboxRow } from '../form/checkbox-row.tsx';
import { SegmentedControl } from '../form/segmented-control.tsx';
import { Select } from '../form/select.tsx';
import { SwitchRow } from '../form/switch-row.tsx';
import { TextAreaField } from '../form/text-area-field.tsx';
import { TextField } from '../form/text-field.tsx';
import { localizedEntry } from '../format/index.ts';
import { FOOD_FIELDS, LEGAL_CLAIM_DIETS, NUTRIENT_CODES } from './food-facts-codes.ts';
import { FOOD_FACTS_COPY, type FoodFactsCopy } from './food-facts-copy.ts';
import {
  markOf,
  marked,
  markedCount,
  noneOfThese,
  servingsPerPackage,
  statementCompleteOf,
  unofferedOf,
  type AllergenMark,
  type FoodChange,
  type FoodValue,
  type FoodValues,
  type NetQuantityInput,
} from './food-facts-logic.ts';

/** One field of the Food facts group as the product forms read it (OwnFormField). */
export interface FoodFactsField {
  readonly code: string;
  readonly dataType: string;
  readonly required: boolean;
  readonly names: Readonly<Record<string, string>>;
  readonly options: readonly {
    readonly code: string;
    readonly labels: Readonly<Record<string, string>>;
  }[];
}

export interface FoodFactsSectionProps {
  /** The Food facts fields of the product's feature set (others are left out by the caller). */
  readonly fields: readonly FoodFactsField[];
  readonly values: FoodValues;
  readonly defaultLocale: string;
  /** Applies the changes in one step (a mark moves an allergen between two lists at once). */
  readonly onChange: (changes: readonly FoodChange[]) => void;
  /** The form's own message for a field (a refused value or a number out of its bounds). */
  readonly errorOf?: (code: string) => string | undefined;
  /** Refusals of the last submit with a `food-facts.*` code, by attribute path. */
  readonly issues?: readonly { readonly path: string; readonly code: string }[];
  /** The single variant's net quantity, for the servings-per-package line; null when unknown. */
  readonly netQuantity?: NetQuantityInput | null;
  readonly disabled?: boolean;
  /** Tools of the form at the top of the card, such as "Copy from another product…". */
  readonly tools?: ReactNode;
  /** A notice of the form under the intro, full width (for example "Copied from …"). */
  readonly notice?: ReactNode;
  /**
   * Changes when the form replaces the facts as a whole (a copy from another product): the
   * screen-only "None" marks are dropped then, so none of them outlives the facts it was for.
   */
  readonly marksResetKey?: number;
  /**
   * What a label photo reading filled in and the seller has not changed since (DA3 part 5b): the
   * allergens (codes) and the attributes (codes) that carry a "Read from label" mark. The mark is
   * information only; nothing is saved or ticked because of it.
   */
  readonly fromLabel?: {
    readonly allergens: readonly string[];
    readonly fields: readonly string[];
  };
  /** The card's words; English without it. */
  readonly copy?: FoodFactsCopy;
}

const labelOf = (map: Readonly<Record<string, string>>, locale: string, fallback: string) =>
  localizedEntry(map, locale)?.text ?? fallback;

const MARKS: readonly Exclude<AllergenMark, ''>[] = ['contains', 'may-contain', 'none'];

/**
 * The Food facts card of a product form (diet and allergen plan section 8, DA3): diet ticks, one
 * allergen grid with three-way buttons and "None of these", the "Allergen statement complete"
 * switch, ingredients and the optional nutrition panel. Shown in place of the generic details for
 * the fields of the locked Food facts group. Nothing here is health advice; every value is the
 * seller's from the label.
 */
export function FoodFactsSection({
  fields,
  values,
  defaultLocale,
  onChange,
  errorOf = () => undefined,
  issues = [],
  netQuantity = null,
  disabled = false,
  tools,
  notice,
  marksResetKey = 0,
  fromLabel,
  copy = FOOD_FACTS_COPY,
}: FoodFactsSectionProps) {
  const [noneMarks, setNoneMarks] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    setNoneMarks(new Set());
  }, [marksResetKey]);
  const noneHelpId = useId();
  const field = (code: string) => fields.find((item) => item.code === code);
  const contains = field(FOOD_FIELDS.contains);
  if (contains === undefined) return null;
  const name = (code: string) => {
    const found = field(code);
    return found === undefined ? code : labelOf(found.names, defaultLocale, code);
  };
  const issuesAt = (...paths: string[]) => [
    ...new Set(
      issues
        .filter((issue) => paths.includes(issue.path))
        .map((issue) => copy.issues[issue.code] ?? copy.issueFallback),
    ),
  ];
  const set = (code: string, value: FoodValue | undefined) => onChange([{ code, value }]);
  const labelAllergens = fromLabel?.allergens ?? [];
  const labelFields = fromLabel?.fields ?? [];
  const labelNote = (...codes: readonly string[]) =>
    codes.some((code) => labelFields.includes(code)) ? (
      <p className="text-sm text-attention-fg">{copy.fromLabelNote}</p>
    ) : null;
  const text = (code: string) => {
    const value = values[code];
    return typeof value === 'string' ? value : '';
  };

  const allergens = contains.options.map((option) => ({
    code: option.code,
    label: labelOf(option.labels, defaultLocale, option.code),
  }));
  const offered = allergens.map((item) => item.code);
  const complete = statementCompleteOf(values);
  const count = markedCount(values, offered, noneMarks);
  const markOptions = MARKS.map((mark) => ({
    value: mark,
    label: copy.marks[mark],
    ...(mark === 'contains' ? { tone: 'critical' as const } : {}),
  }));
  const unoffered = unofferedOf(values, offered);
  const noneOnScreen =
    !complete &&
    offered.some((code) => noneMarks.has(code) && markOf(values, code, noneMarks) === 'none');
  const shownErrors = (...codes: string[]) => [
    ...new Set(codes.map((code) => errorOf(code)).filter((text) => text !== undefined)),
  ];
  const problems = (list: readonly string[]) =>
    list.map((message) => (
      <p key={message} className="text-sm text-critical-fg">
        {message}
      </p>
    ));

  function mark(allergen: string, next: string) {
    const chosen = next as AllergenMark;
    setNoneMarks((current) => {
      const copy = new Set(current);
      if (chosen === 'none') copy.add(allergen);
      else copy.delete(allergen);
      return copy;
    });
    onChange(marked(values, allergen, chosen));
  }

  const diet = field(FOOD_FIELDS.diet);
  const chosenDiets = Array.isArray(values[FOOD_FIELDS.diet])
    ? (values[FOOD_FIELDS.diet] as readonly string[])
    : [];
  const dietIssues = issuesAt(FOOD_FIELDS.diet);
  const allergenIssues = issuesAt(FOOD_FIELDS.contains, FOOD_FIELDS.mayContain);
  const nutritionIssues = issuesAt(FOOD_FIELDS.basis, ...NUTRIENT_CODES);
  const servings = servingsPerPackage(values, netQuantity);
  const nutrients = NUTRIENT_CODES.filter((code) => field(code) !== undefined);
  const basis = field(FOOD_FIELDS.basis);

  const numberField = (code: string) =>
    field(code) === undefined ? null : (
      <TextField
        key={code}
        name={`attribute.${code}`}
        label={name(code)}
        type="text"
        inputMode={code === FOOD_FIELDS.shelfLife ? 'numeric' : 'decimal'}
        dir="ltr"
        optionalLabel={copy.optional}
        value={text(code)}
        disabled={disabled}
        error={errorOf(code)}
        onChange={(event) => set(code, event.target.value === '' ? undefined : event.target.value)}
      />
    );

  return (
    <Card title={copy.title}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="m-0 text-sm text-fg-secondary">{copy.intro}</p>
        {tools ?? null}
      </div>
      {notice ?? null}

      {diet === undefined ? null : (
        <fieldset className="flex flex-col gap-2" disabled={disabled}>
          <legend className="text-sm font-medium text-fg">{copy.diet}</legend>
          <p className="text-sm text-fg-muted">{copy.dietHelp}</p>
          {diet.options.map((option) => (
            <CheckboxRow
              key={option.code}
              name={`attribute.${FOOD_FIELDS.diet}.${option.code}`}
              label={labelOf(option.labels, defaultLocale, option.code)}
              {...((LEGAL_CLAIM_DIETS as readonly string[]).includes(option.code)
                ? { help: copy.legalClaim }
                : {})}
              touch
              checked={chosenDiets.includes(option.code)}
              onChange={(event) => {
                const next = event.target.checked
                  ? [...chosenDiets, option.code]
                  : chosenDiets.filter((code) => code !== option.code);
                set(FOOD_FIELDS.diet, next.length === 0 ? undefined : next);
              }}
            />
          ))}
          {problems([...shownErrors(FOOD_FIELDS.diet), ...dietIssues])}
        </fieldset>
      )}

      <fieldset className="flex flex-col gap-3" disabled={disabled}>
        <legend className="text-sm font-medium text-fg">{copy.allergens}</legend>
        <p className="text-sm text-fg-muted">{copy.allergensHelp}</p>
        <div className="flex max-w-3xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-sm text-fg-secondary" aria-live="polite">
            {copy.progress(count, offered.length)}
          </span>
          <Button
            type="button"
            variant="secondary"
            disabled={disabled}
            aria-describedby={noneHelpId}
            onClick={() => {
              setNoneMarks(new Set(offered));
              onChange(noneOfThese());
            }}
          >
            {copy.noneOfThese}
          </Button>
        </div>
        <p id={noneHelpId} className="text-sm text-fg-muted">
          {copy.noneOfTheseHelp}
        </p>
        <p className={noneOnScreen ? 'text-sm text-attention-fg' : 'sr-only'} aria-live="polite">
          {noneOnScreen ? copy.noneKeptOnlyComplete : ''}
        </p>
        <ul className="flex max-w-3xl flex-col divide-y divide-line rounded-md border border-line">
          {allergens.map((allergen) => (
            <li
              key={allergen.code}
              className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="flex flex-wrap items-center gap-2 text-sm text-fg">
                {allergen.label}
                {labelAllergens.includes(allergen.code) ? (
                  <span className="rounded-sm border border-attention-solid px-1.5 py-0.5 text-xs text-attention-fg">
                    {copy.fromLabel}
                  </span>
                ) : null}
              </span>
              <SegmentedControl
                label={copy.markLabel(allergen.label)}
                value={markOf(values, allergen.code, noneMarks)}
                options={markOptions}
                disabled={disabled}
                touch
                className="w-full sm:w-auto [&>button]:flex-1"
                onChange={(next) => mark(allergen.code, next)}
              />
            </li>
          ))}
        </ul>
        {unoffered.length === 0 ? null : (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-fg">{copy.notOffered}</p>
            <ul className="flex flex-wrap gap-2">
              {unoffered.map((code) => (
                <li key={code}>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={disabled}
                    aria-label={copy.remove(code)}
                    onClick={() => onChange(marked(values, code, ''))}
                  >
                    {code} · {copy.removeShort}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {problems([
          ...shownErrors(FOOD_FIELDS.contains, FOOD_FIELDS.mayContain),
          ...allergenIssues,
        ])}
        {field(FOOD_FIELDS.statementComplete) === undefined ? null : (
          <SwitchRow
            name={`attribute.${FOOD_FIELDS.statementComplete}`}
            label={copy.complete}
            help={copy.completeHelp}
            checked={complete}
            disabled={disabled}
            onCheckedChange={(checked) =>
              set(FOOD_FIELDS.statementComplete, checked ? true : undefined)
            }
          />
        )}
        {problems(shownErrors(FOOD_FIELDS.statementComplete))}
        {!complete && offered.length > 0 && count === offered.length ? (
          <Banner tone="info">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{copy.allMarked}</span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={disabled}
                onClick={() => set(FOOD_FIELDS.statementComplete, true)}
              >
                {copy.completeOn}
              </Button>
            </div>
          </Banner>
        ) : null}
      </fieldset>

      {field(FOOD_FIELDS.ingredients) === undefined ? null : (
        <TextAreaField
          name={`attribute.${FOOD_FIELDS.ingredients}`}
          label={name(FOOD_FIELDS.ingredients)}
          optionalLabel={copy.optional}
          rows={4}
          value={text(FOOD_FIELDS.ingredients)}
          disabled={disabled}
          error={errorOf(FOOD_FIELDS.ingredients)}
          onChange={(event) =>
            set(FOOD_FIELDS.ingredients, event.target.value === '' ? undefined : event.target.value)
          }
        />
      )}
      {labelNote(FOOD_FIELDS.ingredients)}

      {nutrients.length === 0 && basis === undefined ? null : (
        <fieldset className="flex flex-col gap-3" disabled={disabled}>
          <legend className="text-sm font-medium text-fg">{copy.nutrition}</legend>
          <p className="text-sm text-fg-muted">{copy.nutritionHelp}</p>
          {basis === undefined ? null : (
            <Select
              name={`attribute.${FOOD_FIELDS.basis}`}
              label={name(FOOD_FIELDS.basis)}
              placeholder={copy.basisPlaceholder}
              options={basis.options.map((option) => ({
                value: option.code,
                label: labelOf(option.labels, defaultLocale, option.code),
              }))}
              value={text(FOOD_FIELDS.basis)}
              disabled={disabled}
              error={errorOf(FOOD_FIELDS.basis)}
              onChange={(event) =>
                set(FOOD_FIELDS.basis, event.target.value === '' ? undefined : event.target.value)
              }
            />
          )}
          <div className="grid gap-3 sm:grid-cols-2">{nutrients.map(numberField)}</div>
          {labelNote(FOOD_FIELDS.basis, ...NUTRIENT_CODES)}
          {problems(nutritionIssues)}
        </fieldset>
      )}
      {field(FOOD_FIELDS.servingSize) === undefined &&
      field(FOOD_FIELDS.shelfLife) === undefined ? null : (
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {numberField(FOOD_FIELDS.servingSize)}
            {numberField(FOOD_FIELDS.shelfLife)}
          </div>
          {labelNote(FOOD_FIELDS.servingSize)}
          {servings === null ? null : (
            <p className="text-sm text-fg-secondary">{copy.servings(servings)}</p>
          )}
        </div>
      )}
    </Card>
  );
}
