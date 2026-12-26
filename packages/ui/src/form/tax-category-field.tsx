'use client';

import { useRef } from 'react';
import { Button } from './button.tsx';
import { Select, type SelectOption } from './select.tsx';
import type { CategoryTaxDefault } from './tax-choice.ts';
import { TaxReasonField, type TaxReasonLabels } from './tax-reason-field.tsx';

export interface TaxCategoryFieldLabels {
  readonly label: string;
  readonly placeholder: string;
  /** What the tax category decides; shown until a category is chosen. */
  readonly help: string;
  /** The value is the category's: "Taxable comes from the category." */
  readonly fromCategory: (value: string) => string;
  /** Nothing is chosen while the category gives a value: "The category gives Taxable." */
  readonly empty: (value: string) => string;
  /** The category gives another value and a reason is needed: "The category gives Taxable. Why?" */
  readonly differs: (value: string) => string;
  /** The published product had another value already: no reason is asked. */
  readonly differsKept: (value: string) => string;
  /** The category gives nothing: it must be chosen here. */
  readonly mustChoose: string;
  /** Puts the category's value back: "Use Taxable". */
  readonly useDefault: (value: string) => string;
  readonly reason: TaxReasonLabels;
}

export interface TaxCategoryFieldProps {
  readonly labels: TaxCategoryFieldLabels;
  readonly options: readonly SelectOption[];
  readonly value: string;
  readonly reason: string;
  /** What the main category gives; null when it gives nothing. */
  readonly categoryDefault: CategoryTaxDefault;
  /** False until a main category is chosen. */
  readonly hasCategory: boolean;
  readonly reasonRequired: boolean;
  /** The last submit was refused because of the reason. */
  readonly reasonRefused?: boolean;
  readonly onValue: (code: string) => void;
  readonly onReason: (reason: string) => void;
}

/**
 * The tax category of a product: it starts with the value of its category, says so, and asks for
 * a reason when another value is chosen.
 */
export function TaxCategoryField({
  labels,
  options,
  value,
  reason,
  categoryDefault,
  hasCategory,
  reasonRequired,
  reasonRefused = false,
  onValue,
  onReason,
}: TaxCategoryFieldProps) {
  const labelOf = (code: string) => options.find((option) => option.value === code)?.label ?? code;
  const select = useRef<HTMLSelectElement>(null);
  const differs = categoryDefault !== null && value !== categoryDefault;
  const note = !hasCategory
    ? labels.help
    : categoryDefault === null
      ? labels.mustChoose
      : (value === ''
          ? labels.empty
          : !differs
            ? labels.fromCategory
            : reasonRequired
              ? labels.differs
              : labels.differsKept)(labelOf(categoryDefault));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col items-start gap-1">
        <div className="w-full">
          <Select
            ref={select}
            name="taxCategoryCode"
            label={labels.label}
            placeholder={labels.placeholder}
            help={<span role="status">{note}</span>}
            options={options}
            value={value}
            required
            onChange={(event) => onValue(event.target.value)}
          />
        </div>
        {categoryDefault !== null && differs ? (
          <Button
            variant="link"
            className="min-h-(--mp-size-control) text-start"
            onClick={() => {
              onValue(categoryDefault);
              // The button goes away with the difference; the focus stays with the field.
              select.current?.focus();
            }}
          >
            {labels.useDefault(labelOf(categoryDefault))}
          </Button>
        ) : null}
      </div>
      {differs && value !== '' ? (
        <TaxReasonField
          name="taxReason"
          labels={labels.reason}
          value={reason}
          required={reasonRequired}
          showError={reasonRefused}
          onChange={onReason}
        />
      ) : null}
    </div>
  );
}
