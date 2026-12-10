'use client';

import { Select, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { NET_QUANTITY_UNITS, netQuantityProblem } from './variant-fields.ts';

/**
 * Net quantity (core group plan, phase 2): how much product the pack holds, an amount and a unit
 * side by side. Optional; a problem shows under the amount (the unit picker names its own label).
 * Used for each variant in the variants editor, and once for a product without variants.
 */
export function NetQuantityField({
  name,
  amount,
  unit,
  help = true,
  inCard = false,
  onChange,
}: {
  /** The form name prefix: `<name>.amount` and `<name>.unit`. */
  readonly name: string;
  readonly amount: string;
  readonly unit: string;
  /** Show the help line under the row (off where an earlier row already shows it). */
  readonly help?: boolean;
  /** In the card of its own (a product without variants): the card title already says "Net quantity", so the field says "Amount". */
  readonly inCard?: boolean;
  readonly onChange: (next: { readonly amount: string; readonly unit: string }) => void;
}) {
  const t = useTranslations('catalog.productForm.net-quantity');
  const problem = netQuantityProblem(amount, unit);
  const helpId = `${name}-help`;
  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-2 gap-3 sm:max-w-md">
        <TextField
          name={`${name}.amount`}
          label={t(inCard ? 'amount-in-card' : 'amount')}
          {...(help ? { describedBy: helpId } : {})}
          inputMode="decimal"
          autoComplete="off"
          dir="ltr"
          value={amount}
          error={problem === null ? undefined : t(`problem.${problem}`)}
          onChange={(event) => onChange({ amount: event.target.value, unit })}
        />
        <Select
          name={`${name}.unit`}
          label={t('unit')}
          placeholder={t('unit-placeholder')}
          options={NET_QUANTITY_UNITS.map((code) => ({
            value: code,
            label: t(`unit-option.${code}`),
          }))}
          value={unit}
          onChange={(event) => onChange({ amount, unit: event.target.value })}
        />
      </div>
      {help ? (
        <p id={helpId} className="text-sm text-fg-muted">
          {t('amount-help')}
        </p>
      ) : null}
    </div>
  );
}
