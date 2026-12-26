'use client';

import { useState } from 'react';
import { TAX_REASON_MAX, taxReasonFits, taxReasonLength, tidyTaxReason } from './tax-choice.ts';
import { TextAreaField } from './text-area-field.tsx';

export interface TaxReasonLabels {
  readonly label: string;
  /** Who reads the reason, and how long it is. */
  readonly help: string;
  /** The same help when the reason must be written: "Required. …". Without it `help` is used. */
  readonly requiredHelp?: string;
  /** "12 / 500". */
  readonly counter: (length: number, max: number) => string;
  /** The error of a reason that is missing or too short. */
  readonly short: string;
  readonly long: string;
  readonly optional: string;
}

export interface TaxReasonFieldProps {
  readonly name: string;
  readonly labels: TaxReasonLabels;
  readonly value: string;
  readonly required: boolean;
  /** Shows the error at once (a refused submit), not only after the field was left. */
  readonly showError?: boolean;
  readonly disabled?: boolean;
  readonly onChange: (reason: string) => void;
}

/** Why a product's tax category differs from the one of its category: written, counted, checked. */
export function TaxReasonField({
  name,
  labels,
  value,
  required,
  showError = false,
  disabled = false,
  onChange,
}: TaxReasonFieldProps) {
  const [left, setLeft] = useState(false);
  const length = taxReasonLength(value);
  const blank = tidyTaxReason(value) === '';
  const wrong = blank ? required : !taxReasonFits(value);
  const error = !wrong
    ? undefined
    : length > TAX_REASON_MAX
      ? labels.long
      : showError || left
        ? labels.short
        : undefined;
  return (
    <TextAreaField
      name={name}
      label={labels.label}
      help={required ? (labels.requiredHelp ?? labels.help) : labels.help}
      counter={labels.counter(length, TAX_REASON_MAX)}
      error={error}
      optionalLabel={required ? undefined : labels.optional}
      required={required}
      rows={3}
      disabled={disabled}
      value={value}
      onBlur={() => setLeft(true)}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
