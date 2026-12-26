'use client';

import { Banner, Button, Dialog, RadioGroup, Select, TextField } from '@mondapac/ui';
import { isolate } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useTaxCategoryOptions } from '../shared/tax-category-options.ts';
import { formatMinor, minorOf } from '../shipping/money.ts';
import { parsePercent, percentInput, percentOf } from './rates.ts';
import {
  TAX_RATE_VERSIONS_PATH,
  type RateVersionList,
  type TriedAmount,
  type TryAmountAnswer,
} from './types.ts';
import { useTaxCall } from './use-tax-call.ts';

const SELLERS = { yes: true, no: false, unknown: null } as const;
type SellerChoice = keyof typeof SELLERS;

/**
 * "Try an amount": the tax and the commission of one line of goods under the rates in force, beside
 * another version when one is chosen. The API works it out with the rules of an order; nothing is
 * stored. A change of a field clears the answer, so figures never stand beside other inputs.
 */
export function TryDialog({
  list,
  csrfToken,
  onClose,
}: {
  readonly list: RateVersionList;
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('tax.try');
  const tt = useTranslations('tax');
  const errors = useTranslations('tax.error');
  const locale = useLocale();
  const { send, pending, problem } = useTaxCall(csrfToken);
  const categories = useTaxCategoryOptions(list.categories);
  const others = list.versions.filter(({ state }) => state === 'draft' || state === 'scheduled');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState(categories[0]?.value ?? '');
  const [seller, setSeller] = useState<SellerChoice>('yes');
  const [commission, setCommission] = useState(
    list.usualCommissionBps === null ? '' : percentInput(list.usualCommissionBps),
  );
  const [versionId, setVersionId] = useState(others[0]?.id ?? '');
  const [answer, setAnswer] = useState<TryAmountAnswer | null>(null);
  const [tries, setTries] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const amountMinor = minorOf(amount.replaceAll(',', ''), list.currency);
  const commissionRateBps = parsePercent(commission);
  const tried = tries > 0;
  const nameOf = (id: string | null) =>
    id === null ? tt('built-in') : (list.versions.find((v) => v.id === id)?.name ?? '');
  const money = (minor: string) => formatMinor(minor, list.currency, locale);

  useEffect(() => {
    if (tries > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);

  // The figures stand below the fields, so on a phone they would appear out of sight.
  useEffect(() => {
    if (answer !== null || problem !== null) result.current?.scrollIntoView?.({ block: 'start' });
  }, [answer, problem]);

  /** Every change of an input makes the figures below it old. */
  const changed =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setAnswer(null);
    };

  async function work() {
    setTries((n) => n + 1);
    if (amountMinor === null || commissionRateBps === null) return;
    setAnswer(
      await send<TryAmountAnswer>('POST', `${TAX_RATE_VERSIONS_PATH}/try`, {
        amountMinor: String(amountMinor),
        categoryCode: category === '' ? null : category,
        sellerRegistered: SELLERS[seller],
        commissionRateBps,
        versionId: versionId === '' ? null : versionId,
      }),
    );
  }

  const columns: { readonly label: string; readonly tried: TriedAmount }[] =
    answer === null
      ? []
      : [
          { label: t('now', { name: nameOf(answer.current.versionId) }), tried: answer.current },
          ...(answer.chosen === null
            ? []
            : [{ label: nameOf(answer.chosen.versionId), tried: answer.chosen }]),
        ];
  const figures: readonly (readonly [string, (line: TriedAmount) => string])[] = [
    [t('rate'), (line) => percentOf(line.rateBps, locale)],
    [t('tax'), (line) => money(line.taxMinor)],
    [t('net'), (line) => money(line.netMinor)],
    [t('gross'), (line) => money(line.grossMinor)],
    [t('commission-figure'), (line) => money(line.commissionMinor)],
  ];

  return (
    <Dialog
      open
      size="form"
      title={t('title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('close')}
          </Button>
          <Button loading={pending} onClick={() => void work()}>
            {t('work-out')}
          </Button>
        </>
      }
    >
      <form
        ref={form}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void work();
        }}
      >
        <p className="m-0 text-sm text-fg-muted">{t('about')}</p>
        <TextField
          label={t(list.pricesIncludeTax ? 'amount-with' : 'amount-without', {
            currency: list.currency,
          })}
          inputMode="decimal"
          autoComplete="off"
          value={amount}
          error={tried && amountMinor === null ? t('amount-invalid') : undefined}
          onChange={(event) => changed(setAmount)(event.target.value)}
        />
        <Select
          label={t('category')}
          value={category}
          options={[...categories, { value: '', label: t('no-category') }]}
          onChange={(event) => changed(setCategory)(event.target.value)}
        />
        <RadioGroup
          legend={t('seller')}
          name="tax-try-seller"
          value={seller}
          options={(['yes', 'no', 'unknown'] as const).map((value) => ({
            value,
            label: t(`seller-${value}`),
          }))}
          onChange={(value) => changed(setSeller)(value as SellerChoice)}
        />
        <TextField
          label={t('commission')}
          inputMode="decimal"
          autoComplete="off"
          value={commission}
          error={tried && commissionRateBps === null ? tt('form.rate-invalid') : undefined}
          onChange={(event) => changed(setCommission)(event.target.value)}
        />
        <Select
          label={t('version')}
          value={versionId}
          options={[
            { value: '', label: t('no-version') },
            ...others.map(({ id, name, state }) => ({
              value: id,
              label: `${isolate(name, locale)} (${tt(`state.${state}`)})`,
            })),
          ]}
          onChange={(event) => changed(setVersionId)(event.target.value)}
        />
        {/* Enter in a field works it out. */}
        <button type="submit" hidden />
      </form>
      <div ref={result} aria-live="polite" className="mt-4 empty:mt-0">
        {problem === null ? null : <Banner tone="critical">{errors(problem)}</Banner>}
        {answer === null ? null : (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-sm" data-testid="tax-tried">
              <caption className="sr-only">{t('answer')}</caption>
              <thead className="bg-muted text-fg-muted">
                <tr>
                  <td className="px-3 py-2" />
                  {columns.map(({ label }) => (
                    <th
                      key={label}
                      scope="col"
                      className="break-words px-3 py-2 text-end font-medium"
                    >
                      <bdi>{label}</bdi>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line-row">
                {figures.map(([label, figure]) => (
                  <tr key={label}>
                    <th scope="row" className="px-3 py-2 text-start font-normal text-fg-muted">
                      {label}
                    </th>
                    {columns.map((column) => (
                      <td key={column.label} className="px-3 py-2 text-end tabular-nums">
                        {figure(column.tried)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Dialog>
  );
}
