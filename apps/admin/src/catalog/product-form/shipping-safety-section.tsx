'use client';

import { Card, Select } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { DANGEROUS_GOODS_CLASSES, STORAGE_TEMPERATURES } from './shipping-safety.ts';

/**
 * "Shipping and safety" (core group plan, phase 1): how the product is stored and carried. The
 * storage temperature is required to submit and has no default; dangerous goods is recommended.
 */
export function ShippingSafetySection({
  storageTemperature,
  dangerousGoods,
  temperatureError,
  dangerousGoodsError,
  onTemperature,
  onDangerousGoods,
}: {
  readonly storageTemperature: string;
  readonly dangerousGoods: string;
  readonly temperatureError?: string | undefined;
  readonly dangerousGoodsError?: string | undefined;
  readonly onTemperature: (code: string) => void;
  readonly onDangerousGoods: (code: string) => void;
}) {
  const t = useTranslations('catalog.productForm.shipping-safety');
  return (
    <Card title={t('title')}>
      <Select
        name="storageTemperature"
        label={t('temperature')}
        placeholder={t('temperature-placeholder')}
        help={t('temperature-help')}
        options={STORAGE_TEMPERATURES.map((code) => ({
          value: code,
          label: t(`temperature-option.${code}`),
        }))}
        value={storageTemperature}
        error={temperatureError}
        onChange={(event) => onTemperature(event.target.value)}
      />
      <Select
        name="dangerousGoods"
        label={t('dangerous-goods')}
        placeholder={t('dangerous-goods-placeholder')}
        help={t('dangerous-goods-help')}
        options={DANGEROUS_GOODS_CLASSES.map((code) => ({
          value: code,
          label: t(`dangerous-goods-option.${code}`),
        }))}
        value={dangerousGoods}
        error={dangerousGoodsError}
        onChange={(event) => onDangerousGoods(event.target.value)}
      />
    </Card>
  );
}
