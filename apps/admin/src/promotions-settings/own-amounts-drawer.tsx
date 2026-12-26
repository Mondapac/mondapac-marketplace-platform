'use client';

import { Button, Select, SettingsDrawer, TextField, useConfirm } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';
import { useDrawerLabels } from '../settings/drawer-labels.ts';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';
import { parseAmount } from '../wallet/money.ts';
import { decimalOf } from './form.ts';
import type { OwnAmount } from './free-delivery-form.ts';

const P = 'promotionsSettings.free-delivery';

interface Row {
  readonly key: string;
  /** A decimal amount in the Market currency, as typed. */
  readonly value: string;
}

/**
 * The areas, or the sellers, with a free-delivery amount of their own, in a drawer. Done hands the
 * list back to the page's draft; the page's Save bar saves it with everything else. Taking an
 * amount away asks first.
 */
export function OwnAmountsDrawer({
  kind,
  rows: initial,
  defaultMinor,
  currency,
  money,
  nameOf,
  isUnknown,
  adder,
  onDone,
  onClose,
}: {
  readonly kind: 'areas' | 'sellers';
  readonly rows: readonly OwnAmount[];
  /** What the others use: the default as saved, and what an added one starts with. */
  readonly defaultMinor: string;
  readonly currency: string;
  readonly money: (minor: string) => string;
  readonly nameOf: (key: string) => string;
  /** An area code that Service areas does not hold: it can only be removed. */
  readonly isUnknown: (key: string) => boolean;
  /** The control that adds one; the listed keys are left out of its choices. */
  readonly adder: (listed: ReadonlySet<string>, add: (key: string) => void) => ReactNode;
  readonly onDone: (rows: readonly OwnAmount[]) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations(P);
  const labels = useDrawerLabels(t('drawer.done'));
  const { ask: askDefault, dialog: defaultDialog } = useConfirm();
  const { ask: askRemove, dialog: removeDialog } = useConfirmRemove();
  const [start] = useState<readonly Row[]>(() =>
    initial.map((row) => ({ key: row.key, value: decimalOf(row.minor, currency) })),
  );
  const [rows, setRows] = useState(start);
  const [checked, setChecked] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const added = useRef<string | null>(null);

  const invalid = (row: Row) => !isUnknown(row.key) && !parseAmount(row.value, currency).ok;
  const focusRow = (key: string) =>
    [...(list.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])]
      .find((node) => node.dataset.row === key)
      ?.querySelector('input')
      ?.focus();

  function add(key: string) {
    if (key === '') return;
    if (rows.some((row) => row.key === key)) {
      focusRow(key);
      return;
    }
    added.current = key;
    setRows((current) => [...current, { key, value: decimalOf(defaultMinor, currency) }]);
  }

  function drop(key: string) {
    setRows((current) => current.filter((row) => row.key !== key));
    // The button that was pressed is gone: the focus stays in the list.
    list.current?.focus();
  }

  function takeAway(row: Row) {
    const name = nameOf(row.key);
    if (isUnknown(row.key)) {
      askRemove({ what: { name }, effect: 'save', onConfirm: () => drop(row.key) });
      return;
    }
    askDefault({
      title: t('drawer.ask-title', { name }),
      body: <p className="m-0">{t('drawer.ask-body', { amount: money(defaultMinor) })}</p>,
      confirmLabel: t('drawer.use-default'),
      cancelLabel: t('drawer.ask-cancel'),
      onConfirm: () => drop(row.key),
    });
  }

  function submit() {
    const wrong = rows.find(invalid);
    if (wrong !== undefined) {
      setChecked(true);
      focusRow(wrong.key);
      return;
    }
    const was = new Map(initial.map((row) => [row.key, row.minor]));
    onDone(
      rows.map((row) => {
        const amount = parseAmount(row.value, currency);
        return { key: row.key, minor: amount.ok ? amount.minor : (was.get(row.key) ?? '') };
      }),
    );
  }

  const dirty =
    rows.length !== start.length ||
    rows.some((row, index) => row.key !== start[index]?.key || row.value !== start[index].value);

  return (
    <>
      <SettingsDrawer
        open
        title={t(`drawer.${kind}-title`)}
        description={t(`drawer.${kind}-body`, { amount: money(defaultMinor) })}
        labels={labels}
        dirty={dirty}
        onSubmit={submit}
        onClose={onClose}
      >
        <div
          ref={list}
          role="group"
          aria-label={t(`drawer.${kind}-title`)}
          tabIndex={-1}
          className="flex flex-col gap-4 rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus"
        >
          {rows.length === 0 ? (
            <p className="m-0 text-sm text-fg-muted">{t(`drawer.empty-${kind}`)}</p>
          ) : null}
          {rows.map((row) => {
            const name = nameOf(row.key);
            return isUnknown(row.key) ? (
              <div key={row.key} className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="m-0 text-sm font-medium wrap-anywhere text-fg">{name}</p>
                  <p className="m-0 text-sm text-fg-muted">{t('drawer.not-an-area')}</p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  aria-label={t('drawer.remove-for', { name })}
                  onClick={() => takeAway(row)}
                >
                  {t('drawer.remove')}
                </Button>
              </div>
            ) : (
              <div
                key={row.key}
                data-row={row.key}
                ref={(node) => {
                  if (node === null || added.current !== row.key) return;
                  added.current = null;
                  node.querySelector('input')?.focus();
                }}
              >
                <TextField
                  label={name}
                  name={`own-amount-${row.key}`}
                  inputMode="decimal"
                  autoComplete="off"
                  prefix={currency}
                  value={row.value}
                  error={checked && invalid(row) ? t('invalid') : undefined}
                  onChange={(event) =>
                    setRows((current) =>
                      current.map((item) =>
                        item.key === row.key ? { ...item, value: event.target.value } : item,
                      ),
                    )
                  }
                  headAction={
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      aria-label={t('drawer.use-default-for', { name })}
                      onClick={() => takeAway(row)}
                    >
                      {t('drawer.use-default')}
                    </Button>
                  }
                />
              </div>
            );
          })}
        </div>
        <div className="border-t border-line pt-4">
          {adder(new Set(rows.map((row) => row.key)), add)}
        </div>
      </SettingsDrawer>
      {defaultDialog}
      {removeDialog}
    </>
  );
}

/** Adds an area from Service areas, so a code can never be typed wrongly. */
export function AreaAdder({
  options,
  onAdd,
}: {
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly onAdd: (code: string) => void;
}) {
  const t = useTranslations(P);
  // Chosen first, added by the button: the arrow keys pass over areas nobody wants to add.
  const [chosen, setChosen] = useState('');
  return (
    <div className="flex flex-col items-start gap-3">
      <div className="w-full">
        <Select
          label={t('drawer.add-area')}
          help={t('drawer.add-area-help')}
          placeholder={t('drawer.add-area-choose')}
          options={options}
          value={chosen}
          disabled={options.length === 0}
          onChange={(event) => setChosen(event.target.value)}
        />
      </div>
      <Button
        type="button"
        variant="secondary"
        disabled={chosen === ''}
        onClick={() => {
          onAdd(chosen);
          setChosen('');
        }}
      >
        {t('drawer.add-area-button')}
      </Button>
    </div>
  );
}
