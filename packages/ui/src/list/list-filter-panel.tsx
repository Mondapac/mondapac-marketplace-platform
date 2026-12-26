'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Banner } from '../form/banner.tsx';
import { Button } from '../form/button.tsx';
import { IconButton } from '../form/icon-button.tsx';
import { Select, type SelectOption } from '../form/select.tsx';

export interface ListFilterField {
  readonly id: string;
  /** The field's name ("Status"). */
  readonly label: string;
  /** The values it can have; a field with none (and no `control`) is left out by the caller. */
  readonly options: readonly SelectOption[];
  /** Its own value control in place of the select, for values that are searched (a brand). */
  readonly control?: ((control: ListFilterControl) => ReactNode) | undefined;
  /** The label already joins the value ("Amount from"): no "is" between them. */
  readonly omitIs?: boolean | undefined;
}

export interface ListFilterControl {
  readonly label: string;
  /** The value now, '' for none. */
  readonly value: string;
  /**
   * `invalid`: what is typed is no value. Apply then stays on the panel and goes to the control,
   * which says what is wrong, so a filter is never dropped without a word.
   */
  readonly onChange: (value: string, invalid?: boolean) => void;
}

export interface ListFilterLabels {
  readonly title: string;
  readonly matchAll: string;
  readonly field: string;
  readonly fieldPlaceholder: string;
  readonly is: string;
  readonly value: string;
  readonly valuePlaceholder: string;
  readonly remove: string;
  readonly add: string;
  readonly cancel: string;
  readonly apply: string;
}

interface Condition {
  readonly key: number;
  readonly field: string;
  readonly value: string;
  readonly invalid?: boolean;
}

export interface ListFilterPanelProps {
  readonly fields: readonly ListFilterField[];
  /** The conditions now: a value per field id. */
  readonly values: Readonly<Record<string, string>>;
  readonly labels: ListFilterLabels;
  /** What is wrong with the conditions together (a range that ends before it starts), or null. */
  readonly problemOf?: ((values: Readonly<Record<string, string>>) => string | null) | undefined;
  readonly onApply: (values: Record<string, string>) => void;
  readonly close: () => void;
}

/**
 * The filter builder (Figma "Filter panel") of a list: one row per condition (field, "is",
 * value), Add condition, Cancel and Apply. Every condition must hold. A field is used once, so
 * its row offers the fields no other row has taken; a row with no value yet is dropped on apply.
 */
export function ListFilterPanel({
  fields,
  values,
  labels,
  problemOf,
  onApply,
  close,
}: ListFilterPanelProps) {
  const [rows, setRows] = useState<readonly Condition[]>(() => {
    const start = fields.flatMap((field, index) => {
      const value = values[field.id];
      return value === undefined ? [] : [{ key: index, field: field.id, value }];
    });
    return start.length > 0 ? start : [{ key: 100, field: '', value: '' }];
  });
  const [next, setNext] = useState(200);
  const [problem, setProblem] = useState<string | null>(null);
  const items = useRef<HTMLUListElement>(null);

  const change = (key: number, patch: Partial<Condition>) => {
    setProblem(null);
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };
  const taken = (key: number) =>
    new Set(rows.filter((row) => row.key !== key && row.field !== '').map((row) => row.field));
  const canAdd = rows.length < fields.length;

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const wrong = rows.findIndex((row) => row.invalid === true);
        if (wrong >= 0) {
          items.current?.children[wrong]?.querySelector('input')?.focus();
          return;
        }
        const applied: Record<string, string> = {};
        for (const row of rows)
          if (row.field !== '' && row.value !== '') applied[row.field] = row.value;
        const together = problemOf?.(applied) ?? null;
        setProblem(together);
        if (together !== null) return;
        onApply(applied);
        close();
      }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="text-lg font-semibold text-fg">{labels.title}</h2>
        <p className="text-sm text-fg-muted">{labels.matchAll}</p>
      </div>
      {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      <ul ref={items} className="flex flex-col gap-3">
        {rows.map((row) => {
          const used = taken(row.key);
          const field = fields.find((entry) => entry.id === row.field);
          return (
            <li key={row.key} className="flex flex-wrap items-start gap-2 [&_label]:sr-only">
              <div className="min-w-32 basis-full sm:basis-0 sm:flex-1">
                <Select
                  label={labels.field}
                  value={row.field}
                  placeholder={labels.fieldPlaceholder}
                  onChange={(event) =>
                    change(row.key, { field: event.target.value, value: '', invalid: false })
                  }
                  options={fields
                    .filter((field) => !used.has(field.id))
                    .map((field) => ({ value: field.id, label: field.label }))}
                />
              </div>
              {field?.omitIs === true ? null : (
                <span className="flex h-(--mp-size-control) items-center text-sm text-fg-muted">
                  {labels.is}
                </span>
              )}
              <div className="min-w-32 flex-1">
                {field?.control === undefined ? (
                  <Select
                    label={labels.value}
                    value={row.value}
                    placeholder={labels.valuePlaceholder}
                    disabled={row.field === ''}
                    onChange={(event) => change(row.key, { value: event.target.value })}
                    options={field?.options ?? []}
                  />
                ) : (
                  field.control({
                    label: labels.value,
                    value: row.value,
                    onChange: (value, invalid = false) => change(row.key, { value, invalid }),
                  })
                )}
              </div>
              <IconButton
                icon="x"
                label={labels.remove}
                disabled={rows.length === 1 && row.field === ''}
                onClick={() => {
                  setProblem(null);
                  setNext((value) => value + 1);
                  setRows((current) =>
                    current.length === 1
                      ? [{ key: next, field: '', value: '' }]
                      : current.filter((entry) => entry.key !== row.key),
                  );
                }}
              />
            </li>
          );
        })}
      </ul>
      {canAdd ? (
        <div>
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              setRows((current) => [...current, { key: next, field: '', value: '' }]);
              setNext((value) => value + 1);
            }}
          >
            {labels.add}
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line-row pt-3">
        <Button variant="secondary" onClick={close}>
          {labels.cancel}
        </Button>
        <Button type="submit">{labels.apply}</Button>
      </div>
    </form>
  );
}
