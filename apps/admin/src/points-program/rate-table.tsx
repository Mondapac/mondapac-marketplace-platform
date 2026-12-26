'use client';

import { Button, Card, CARD_TABLE, IconButton, Switch, TextField, useConfirm } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MoneyField } from '../wallet/money-field.tsx';
import { inOrder, MAX_RANGES, withNewRange, type RangeForm } from './program-form.ts';
import type { PlanColumn, ProgramPreview } from './types.ts';
import type { ProgramWords } from './words.tsx';

/** An empty cell is no rate at all, so that clearing it leaves nothing behind. */
const withRate = (plans: RangeForm['plans'], id: string, text: string): RangeForm['plans'] =>
  text === ''
    ? Object.fromEntries(Object.entries(plans).filter(([plan]) => plan !== id))
    : { ...plans, [id]: text };

/**
 * The points of A$1 of goods: a column for each plan, a row for each order amount. A range that is
 * off changes nothing; an empty plan cell has the rate of buyers without a plan.
 */
export function RateTable({
  ranges,
  plans,
  currency,
  cost,
  stale,
  words,
  errorOf,
  onChange,
  onTouched,
}: {
  readonly ranges: readonly RangeForm[];
  readonly plans: readonly PlanColumn[];
  readonly currency: string;
  /** What the points of 100 cost, by the same order of the ranges that are on. */
  readonly cost: ProgramPreview['cost'];
  /** The costs are of the draft before the last change. */
  readonly stale: boolean;
  readonly words: ProgramWords;
  readonly errorOf: (path: string) => string | undefined;
  readonly onChange: (ranges: readonly RangeForm[], ...paths: string[]) => void;
  readonly onTouched: (path: string) => void;
}) {
  const t = useTranslations('points-program.earning');
  const confirm = useConfirm();
  const body = useRef<HTMLTableSectionElement>(null);
  const adder = useRef<HTMLButtonElement>(null);
  // The focus moves in the same commit as the rows: a passive effect runs a task later, when the
  // field or button that had it is already gone and the page holds the focus.
  /** The new range, until its amount has the focus. */
  const [added, setAdded] = useState(false);
  useLayoutEffect(() => {
    if (!added) return;
    body.current?.querySelector<HTMLElement>('tr:last-child input')?.focus();
    setAdded(false);
  }, [added]);
  /** A range was removed: the button that adds one takes the focus, once it can. */
  const [removed, setRemoved] = useState(false);
  useLayoutEffect(() => {
    if (!removed) return;
    adder.current?.focus();
    setRemoved(false);
  }, [removed]);
  /** For what runs later than the render that asked for it. */
  const latest = useRef({ ranges, onChange });
  useEffect(() => {
    latest.current = { ranges, onChange };
  });
  const pressed = useRef(false);
  /** Never between the press and the release of a click: the row under the pointer would move away. */
  const sortRows = () => {
    const sort = () => {
      const { ranges: now, onChange: put } = latest.current;
      const sorted = inOrder(now, currency);
      if (sorted !== now) put(sorted, 'rates');
    };
    if (pressed.current) {
      window.addEventListener('mouseup', () => setTimeout(sort, 0), { once: true });
    } else sort();
  };
  useEffect(() => {
    const press = () => {
      pressed.current = true;
    };
    const release = () => {
      pressed.current = false;
    };
    // Mouse events: a tap sends them after its pointer events, and only then the focus moves.
    window.addEventListener('mousedown', press, true);
    window.addEventListener('mouseup', release, true);
    return () => {
      window.removeEventListener('mousedown', press, true);
      window.removeEventListener('mouseup', release, true);
    };
  }, []);
  // Two clubs can have a plan of the same name.
  const twice = (plan: PlanColumn) => plans.some((one) => one !== plan && one.name === plan.name);
  const columns = [
    { id: null, name: words.planName(null) },
    ...plans.map((plan) => ({
      id: plan.id,
      name: twice(plan) ? `${plan.name} (${plan.programName})` : plan.name,
    })),
  ];
  const change = (index: number, patch: Partial<RangeForm>, ...fields: string[]) =>
    onChange(
      ranges.map((one, at) => (at === index ? { ...one, ...patch } : one)),
      ...fields.map((field) => `rates.${index}.${field}`),
    );
  const costRow = (index: number) =>
    ranges[index]?.on === false
      ? undefined
      : cost?.rows[ranges.slice(0, index).filter((one, at) => at === 0 || one.on).length];
  const nameOf = (range: RangeForm, index: number) =>
    index === 0
      ? words.range('0')
      : range.from.trim() === ''
        ? t('new-range')
        : t('range', { amount: `${range.from} ${currency}` });

  return (
    <Card title={t('rates')}>
      <p className="text-sm text-fg-muted">{t('rates-help', { unit: words.major(1) })}</p>
      <div className="overflow-x-auto max-lg:-mx-1 max-lg:px-1">
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{t('rates')}</caption>
          <thead className={CARD_TABLE.head}>
            <tr>
              <th scope="col" className="px-4 py-3 text-start font-medium">
                {t('order')}
              </th>
              {columns.map(({ id, name }) => (
                <th key={id ?? ''} scope="col" className="px-4 py-3 text-start font-medium">
                  {name}
                </th>
              ))}
              <th scope="col" className="px-4 py-3 text-start font-medium">
                {t('on')}
              </th>
              <th scope="col" className="px-4 py-3">
                <span className="sr-only">{t('actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody ref={body} className={CARD_TABLE.body}>
            {ranges.map((range, index) => {
              const name = nameOf(range, index);
              const costs = costRow(index);
              return (
                <tr
                  key={range.key}
                  className={CARD_TABLE.row}
                  // Only once the row is left: its fields never move while someone types in it.
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget)) sortRows();
                  }}
                >
                  <th scope="row" className={`${CARD_TABLE.cell} text-start font-medium`}>
                    {index === 0 ? (
                      <span className="flex min-h-(--mp-size-control) items-center">{name}</span>
                    ) : (
                      <div className="w-40">
                        <MoneyField
                          label={t('from', { currency })}
                          hideFieldLabel
                          prefix={t('from-prefix')}
                          value={range.from}
                          error={errorOf(`rates.${index}.fromMinor`)}
                          onBlur={() => onTouched(`rates.${index}.fromMinor`)}
                          onChange={(event) =>
                            change(index, { from: event.target.value }, 'fromMinor')
                          }
                        />
                      </div>
                    )}
                  </th>
                  {columns.map(({ id, name: plan }) => {
                    const path = id === null ? 'base' : `plans.${id}`;
                    const value = id === null ? range.base : (range.plans[id] ?? '');
                    const price =
                      costs === undefined
                        ? undefined
                        : id === null
                          ? costs.baseMinor
                          : (costs.plans[id] ?? costs.baseMinor);
                    return (
                      <td key={id ?? ''} data-label={plan} className={CARD_TABLE.labelled}>
                        <div className="w-28">
                          <TextField
                            label={t('cell', { plan, range: name })}
                            hideFieldLabel
                            inputMode="decimal"
                            autoComplete="off"
                            dir="ltr"
                            maxLength={5}
                            value={value}
                            placeholder={id === null ? undefined : range.base}
                            help={
                              price === undefined ? undefined : (
                                <span className={stale ? 'opacity-60' : ''}>
                                  {t('cell-cost', {
                                    amount: words.money(price),
                                    of: words.major(100),
                                  })}
                                </span>
                              )
                            }
                            error={errorOf(`rates.${index}.${path}`)}
                            onBlur={() => onTouched(`rates.${index}.${path}`)}
                            onChange={(event) =>
                              change(
                                index,
                                id === null
                                  ? { base: event.target.value }
                                  : { plans: withRate(range.plans, id, event.target.value) },
                                path,
                              )
                            }
                          />
                        </div>
                      </td>
                    );
                  })}
                  <td data-label={t('on')} className={CARD_TABLE.labelled}>
                    <span className="flex min-h-(--mp-size-control) items-center">
                      {index === 0 ? (
                        <span className="text-fg-muted">{t('always')}</span>
                      ) : (
                        <Switch
                          checked={range.on}
                          aria-label={t('switch', { range: name })}
                          onCheckedChange={(on) => change(index, { on }, 'on')}
                        />
                      )}
                    </span>
                  </td>
                  <td className={CARD_TABLE.corner}>
                    {index === 0 ? null : (
                      <IconButton
                        icon="trash"
                        label={t('remove', { range: name })}
                        onClick={() =>
                          confirm.ask({
                            title: t('remove-title', { range: name }),
                            body: t('remove-body'),
                            confirmLabel: t('remove-yes'),
                            cancelLabel: t('remove-no'),
                            onConfirm: () => {
                              // The rows may have been put in order since the question was asked.
                              onChange(
                                latest.current.ranges.filter(({ key }) => key !== range.key),
                                'rates',
                              );
                              setRemoved(true);
                            },
                          })
                        }
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {errorOf('rates') === undefined ? null : (
        <p role="alert" className="text-sm text-critical-fg">
          {errorOf('rates')}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">{t('empty-cell', { of: words.major(100) })}</p>
        <Button
          ref={adder}
          variant="secondary"
          disabled={ranges.length >= MAX_RANGES}
          onClick={() => {
            onChange(withNewRange(ranges));
            setAdded(true);
          }}
        >
          {t('add')}
        </Button>
      </div>
      {confirm.dialog}
    </Card>
  );
}
