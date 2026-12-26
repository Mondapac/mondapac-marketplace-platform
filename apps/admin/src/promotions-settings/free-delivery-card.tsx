'use client';

import {
  Button,
  SettingInput,
  SettingRow,
  SettingSelect,
  SettingSwitch,
  SettingsSection,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { DiscountStatus } from './discount-status.tsx';
import {
  amountRange,
  type FreeDeliveryDraft,
  type FreeDeliveryField,
} from './free-delivery-form.ts';
import type { FreeDeliveryView, FreeShippingMode } from './types.ts';

const P = 'promotionsSettings.free-delivery';
const SUMMARY = 'free-delivery-own-amounts';
const MODES: readonly FreeShippingMode[] = ['WHOLE_CART', 'PER_SELLER'];

/** The rows an error summary links to. */
export const FREE_DELIVERY_ROW = {
  defaultAmount: 'setting-free-delivery-default',
  sellerDefault: 'setting-free-delivery-seller-default',
} as const;

/**
 * Free delivery in one card: what buyers get now, the switch, how it is earned and the default
 * amount. The areas and sellers with an amount of their own are only counted here, so the card
 * stays the same size with 5 areas and with 500; they are edited in a drawer.
 */
export function FreeDeliveryCard({
  saved,
  draft,
  changed,
  invalid,
  money,
  onChange,
  onManage,
}: {
  readonly saved: FreeDeliveryView;
  readonly draft: FreeDeliveryDraft;
  readonly changed: readonly FreeDeliveryField[];
  readonly invalid: readonly FreeDeliveryField[];
  readonly money: (minor: string) => string;
  readonly onChange: (patch: Partial<FreeDeliveryDraft>) => void;
  readonly onManage: (list: 'areas' | 'sellers') => void;
}) {
  const t = useTranslations(P);
  const perSeller = draft.mode === 'PER_SELLER';
  const amountField = perSeller ? 'sellerDefault' : 'defaultAmount';
  const list = perSeller ? 'sellers' : 'areas';

  const known = new Set(saved.areas.map((area) => area.code));
  const ownAreas = draft.areas.filter((row) => known.has(row.key));
  const unknown = draft.areas.length - ownAreas.length;
  const total = saved.areas.length;
  const rangeOf = (rows: FreeDeliveryDraft['areas']) => {
    const range = amountRange(rows);
    if (range === null) return '';
    return range.from === range.to
      ? t('range.one', { from: money(range.from) })
      : t('range.many', { from: money(range.from), to: money(range.to) });
  };
  const sellerSummary =
    draft.sellers.length === 0
      ? t('sellers.all-default')
      : t('sellers.own', { own: draft.sellers.length, range: rangeOf(draft.sellers) });
  const areaSummary =
    total === 0
      ? t('areas.none')
      : ownAreas.length === 0
        ? t('areas.all-default')
        : t('areas.own', {
            own: ownAreas.length,
            total,
            rest: total - ownAreas.length,
            range: rangeOf(ownAreas),
          });
  const summary = [
    perSeller ? sellerSummary : areaSummary,
    ...(perSeller || unknown === 0 ? [] : [t('areas.unknown', { count: unknown })]),
    ...(changed.includes(list) ? [t('unsaved')] : []),
  ].join(' ');

  return (
    <SettingsSection title={t('title')} description={t('intro')}>
      <DiscountStatus
        messages={`${P}.status`}
        enabled={saved.enabled}
        waitingFor={saved.waitingFor}
        unsaved={changed.includes('enabled')}
        onState={saved.mode === 'PER_SELLER' ? 'on-per-seller' : 'on'}
      />
      <SettingRow
        settingId="free-delivery-enabled"
        label={t('field.enabled')}
        help={t('help.enabled')}
        changed={changed.includes('enabled')}
      >
        <SettingSwitch
          name="free-delivery-enabled"
          onText={t('state.on')}
          offText={t('state.off')}
          checked={draft.enabled}
          onCheckedChange={(enabled) => onChange({ enabled })}
        />
      </SettingRow>
      <SettingRow
        id="setting-free-delivery-mode"
        label={t('field.mode')}
        help={t(`help.${draft.mode}`)}
        changed={changed.includes('mode')}
      >
        <SettingSelect
          name="free-delivery-mode"
          options={MODES.map((mode) => ({ value: mode, label: t(`mode.${mode}`) }))}
          value={draft.mode}
          onChange={(event) => onChange({ mode: event.target.value as FreeShippingMode })}
        />
      </SettingRow>
      <SettingRow
        key={amountField}
        id={FREE_DELIVERY_ROW[amountField]}
        label={t(`field.${amountField}`)}
        help={t(`help.${amountField}`)}
        changed={changed.includes(amountField)}
        error={invalid.includes(amountField) ? t('invalid') : undefined}
      >
        <SettingInput
          name={`free-delivery-${amountField}`}
          inputMode="decimal"
          autoComplete="off"
          className="md:max-w-40"
          prefix={saved.currency}
          value={draft[amountField]}
          onChange={(event) => onChange({ [amountField]: event.target.value })}
        />
      </SettingRow>
      <SettingRow
        key={list}
        label={t(`field.${list}`)}
        help={<span id={SUMMARY}>{summary}</span>}
        changed={changed.includes(list)}
        plain
      >
        <Button
          type="button"
          variant="secondary"
          aria-describedby={SUMMARY}
          onClick={() => onManage(list)}
        >
          {t(`${list}.manage`)}
        </Button>
      </SettingRow>
    </SettingsSection>
  );
}
