'use client';

import { Card, SearchSelect, SwitchRow, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useSelectLabels } from '../attributes/select-labels.ts';
import type { CouponOptions } from '../coupons/types.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { partsText } from '../shared/intl.ts';
import { MoneyField } from '../wallet/money-field.tsx';
import { formatMinor } from '../wallet/money.ts';
import type { ProgramField, SideForm } from './program-form.ts';
import type { Side } from './types.ts';

/** What one side gets: store credit, a coupon, points or several. */
export function SideCard({
  side,
  value,
  saved,
  options,
  optionsFailed,
  currency,
  maxReward,
  errorOf,
  onChange,
  onTouched,
}: {
  readonly side: Side;
  readonly value: SideForm;
  /** As published last; null before the first version. */
  readonly saved: SideForm | null;
  /** Null while they are read. */
  readonly options: CouponOptions | null;
  readonly optionsFailed: { readonly retry: () => void } | null;
  readonly currency: string;
  readonly maxReward: string;
  readonly errorOf: (field: ProgramField) => string | undefined;
  readonly onChange: (patch: Partial<SideForm>, ...fields: ProgramField[]) => void;
  readonly onTouched: (field: ProgramField) => void;
}) {
  const t = useTranslations('buyer-referral.form');
  const tc = useTranslations('coupons');
  const locale = useLocale();
  const labels = useSelectLabels();
  const promotions = options?.promotions ?? [];
  const chosen = promotions.find(({ id }) => id === value.promotionId);
  const most = chosen?.reward.amountMinor ?? null;
  const reward = errorOf(side);
  return (
    <Card title={t(`${side}.title`)}>
      <p className="text-sm text-fg-muted">{t(`${side}.help`, { most: maxReward })}</p>
      <SwitchRow
        label={t('credit.on')}
        help={t('credit.help')}
        checked={value.credit}
        changed={saved !== null && saved.credit !== value.credit}
        onCheckedChange={(credit) => onChange({ credit }, side, `${side}.credit`)}
      />
      {value.credit ? (
        <MoneyField
          label={t('credit.amount', { currency })}
          value={value.creditAmount}
          error={errorOf(`${side}.credit`)}
          onBlur={() => onTouched(`${side}.credit`)}
          onChange={(event) =>
            onChange({ creditAmount: event.target.value }, side, `${side}.credit`)
          }
        />
      ) : null}
      <SwitchRow
        label={t('coupon.on')}
        help={t('coupon.help')}
        checked={value.coupon}
        changed={saved !== null && saved.coupon !== value.coupon}
        onCheckedChange={(coupon) =>
          onChange(
            { coupon },
            side,
            `${side}.promotion`,
            `${side}.couponAmount`,
            `${side}.couponDays`,
          )
        }
      />
      {value.coupon ? (
        <>
          <SearchSelect
            label={t('coupon.promotion')}
            help={
              options !== null && promotions.length === 0
                ? t(options.testModeOnly ? 'coupon.no-promotion-test' : 'coupon.no-promotion')
                : t('coupon.promotion-help')
            }
            placeholder={t('coupon.choose')}
            labels={labels}
            required
            error={errorOf(`${side}.promotion`)}
            loading={options === null && optionsFailed === null}
            loadError={optionsFailed === null ? undefined : t('coupon.failed')}
            onRetry={() => optionsFailed?.retry()}
            options={promotions.map((one) => ({
              value: one.id,
              label: one.name,
              description: partsText(
                [
                  formatMinor(one.reward.amountMinor ?? '0', one.currency, locale),
                  one.endsAt === null || options === null
                    ? tc('give.promotion.open')
                    : tc('give.promotion.ends', {
                        when: shortInstantInZone(one.endsAt, locale, options.timeZone, true),
                      }),
                ],
                locale,
              ),
              ...(one.testMode ? { note: tc('test') } : {}),
            }))}
            value={
              value.promotionId === ''
                ? null
                : {
                    value: value.promotionId,
                    // One that cannot be chosen any more: the cost check says why.
                    label: chosen?.name ?? t('coupon.unknown'),
                  }
            }
            onChange={(option) =>
              onChange(
                { promotionId: option?.value ?? '' },
                `${side}.promotion`,
                `${side}.couponAmount`,
              )
            }
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <MoneyField
              label={t('coupon.amount', { currency })}
              help={
                most === null
                  ? undefined
                  : t('coupon.amount-help', { most: formatMinor(most, currency, locale) })
              }
              value={value.couponAmount}
              error={errorOf(`${side}.couponAmount`)}
              onBlur={() => onTouched(`${side}.couponAmount`)}
              onChange={(event) =>
                onChange({ couponAmount: event.target.value }, side, `${side}.couponAmount`)
              }
            />
            <TextField
              label={t('coupon.days')}
              help={t('coupon.days-help')}
              inputMode="numeric"
              autoComplete="off"
              dir="ltr"
              maxLength={3}
              value={value.couponDays}
              error={errorOf(`${side}.couponDays`)}
              onBlur={() => onTouched(`${side}.couponDays`)}
              onChange={(event) =>
                onChange({ couponDays: event.target.value }, `${side}.couponDays`)
              }
            />
          </div>
        </>
      ) : null}
      <SwitchRow
        label={t('points.on')}
        help={t('points.help')}
        checked={value.points}
        changed={saved !== null && saved.points !== value.points}
        onCheckedChange={(points) => onChange({ points }, side, `${side}.points`)}
      />
      {value.points ? (
        <TextField
          label={t('points.count')}
          help={t('points.count-help')}
          inputMode="numeric"
          autoComplete="off"
          dir="ltr"
          maxLength={7}
          value={value.pointsCount}
          error={errorOf(`${side}.points`)}
          onBlur={() => onTouched(`${side}.points`)}
          onChange={(event) =>
            onChange({ pointsCount: event.target.value }, side, `${side}.points`)
          }
        />
      ) : null}
      {reward === undefined ? null : (
        <p role="alert" className="text-sm text-critical-fg">
          {reward}
        </p>
      )}
    </Card>
  );
}
