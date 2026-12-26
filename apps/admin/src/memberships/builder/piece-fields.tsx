'use client';

import { CheckboxRow, SearchSelect, Select, SwitchRow, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { listText } from '../../shared/intl.ts';
import { textOf, type Issues, type PieceForm } from './draft-form.ts';
import type { Piece, PieceField, RefLists } from './types.ts';
import type { PieceText } from './use-piece-text.ts';

/** What every part of the draft form needs besides its own value. */
export interface PartProps {
  readonly text: PieceText;
  readonly refs: RefLists;
  readonly issues: Issues;
  readonly disabled: boolean;
}

/**
 * The controls of one library piece, drawn from its `fields` (ADR-0063 decision 4): a new piece
 * needs no code here. A field type this panel does not know is shown as not editable and goes back
 * as it was read.
 */
export function PieceFields({
  piece,
  form,
  path,
  onChange,
  text,
  refs,
  issues,
  disabled,
}: PartProps & {
  readonly piece: Piece;
  readonly form: PieceForm;
  /** Path of the piece in the draft, as the API names it. */
  readonly path: string;
  readonly onChange: (fields: PieceForm['fields']) => void;
}) {
  const locale = useLocale();
  const t = useTranslations('memberships.builder');
  const set = (name: string, value: unknown) => onChange({ ...form.fields, [name]: value });

  const control = (field: PieceField) => {
    const state = form.fields[field.name];
    const hint = text.boundsText(field);
    const error = issues.has(`${path}.value.${field.name}`)
      ? t(`error.${errorKind(field)}`, { bounds: hint ?? '' })
      : undefined;
    switch (field.type) {
      case 'integer':
      case 'money':
        return (
          <TextField
            label={field.label}
            inputMode="decimal"
            autoComplete="off"
            value={textOf(state)}
            disabled={disabled}
            {...(field.type === 'money' ? { prefix: text.symbol } : {})}
            {...(field.unit === 'bps' ? { prefix: '%' } : {})}
            {...(field.unit === 'micro-usd' ? { prefix: 'US$' } : {})}
            {...(hint === null || error !== undefined ? {} : { help: hint })}
            error={error}
            onChange={(event) => set(field.name, event.target.value)}
          />
        );
      case 'boolean':
        return (
          <SwitchRow
            label={field.label}
            checked={state === true}
            disabled={disabled}
            onCheckedChange={(on) => set(field.name, on)}
          />
        );
      case 'choice':
        return (
          <Select
            label={field.label}
            value={textOf(state)}
            disabled={disabled}
            {...(state === '' ? { placeholder: t('choose') } : {})}
            options={(field.options ?? []).map((value) => ({ value, label: text.option(value) }))}
            error={error}
            onChange={(event) => set(field.name, event.target.value)}
          />
        );
      case 'choices': {
        const chosen = Array.isArray(state) ? (state as string[]) : [];
        return (
          <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" disabled={disabled}>
            <legend className="mb-1.5 p-0 text-sm font-medium text-fg">{field.label}</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {(field.options ?? []).map((value) => (
                <CheckboxRow
                  key={value}
                  label={text.option(value)}
                  checked={chosen.includes(value)}
                  aria-invalid={error === undefined ? undefined : true}
                  onChange={(event) =>
                    set(
                      field.name,
                      // The library's order, whatever the order of the ticks.
                      (field.options ?? []).filter((each) =>
                        each === value ? event.target.checked : chosen.includes(each),
                      ),
                    )
                  }
                />
              ))}
            </div>
            {error === undefined ? null : <p className="text-sm text-critical-fg">{error}</p>}
          </fieldset>
        );
      }
      case 'refs': {
        const chosen = Array.isArray(state) ? (state as string[]) : [];
        const known = refs[field.of ?? ''];
        if (known === undefined) {
          return (
            <Fixed
              label={field.label}
              value={listText(chosen, locale) || t('none')}
              note={t('refs-unavailable')}
              error={error}
            />
          );
        }
        const optionOf = (value: string) =>
          known.find((each) => each.value === value) ?? { value, label: value };
        return (
          <SearchSelect
            multiple
            label={field.label}
            options={known}
            value={chosen.map(optionOf)}
            disabled={disabled}
            {...(field.max === undefined ? {} : { max: field.max })}
            error={error}
            onChange={(next) =>
              set(
                field.name,
                next.map((each) => each.value),
              )
            }
          />
        );
      }
      default:
        return <Fixed label={field.label} value="-" note={t('field-unknown')} error={error} />;
    }
  };

  return (
    <div className="@container">
      <div className="grid gap-4 @[28rem]:grid-cols-2 @[46rem]:grid-cols-3">
        {piece.fields.map((field) => (
          <div
            key={field.name}
            className={`min-w-0 ${field.type === 'choices' || field.type === 'refs' ? 'col-span-full' : ''}`}
          >
            {control(field)}
          </div>
        ))}
      </div>
    </div>
  );
}

const errorKind = (field: PieceField) =>
  field.type === 'integer' || field.type === 'money' ? 'number' : 'choose';

/** A value this page can show and not change. */
function Fixed({
  label,
  value,
  note,
  error,
}: {
  readonly label: string;
  readonly value: string;
  readonly note: string;
  readonly error: string | undefined;
}) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span className="font-medium text-fg">{label}</span>
      <span className="wrap-anywhere text-fg">{value}</span>
      <span className="text-fg-muted">{note}</span>
      {error === undefined ? null : <span className="text-critical-fg">{error}</span>}
    </div>
  );
}
