'use client';

import { Badge } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { listText } from '../shared/intl.ts';
import { usdOf } from './form.ts';
import { ASSISTANT_FEATURES, type AssistantValue } from './types.ts';

/** On or off for an `assistant.seller` value; a plan with no value counts as off. */
export function AssistantBadge({ value }: { readonly value: AssistantValue | null }) {
  const t = useTranslations('memberships');
  return value !== null && value.enabled ? (
    <Badge tone="success">{t('value.on')}</Badge>
  ) : (
    <Badge tone="neutral">{t('value.off')}</Badge>
  );
}

/** The quota and features of a value in one short line, e.g. for a table cell. */
export function useValueSummary() {
  const locale = useLocale();
  const t = useTranslations('memberships');
  return (value: AssistantValue | null): string => {
    if (value === null || !value.enabled) return t('value.none');
    const features = ASSISTANT_FEATURES.filter((f) => value.features.includes(f)).map((f) =>
      t(`feature.${f}`),
    );
    return t('value.summary', {
      messages: value.messagesPerMonth,
      files: value.filesPerMonth,
      rows: value.rowsPerFile,
      cap: usdOf(value.dailySpendCapMicroUsd),
      features: features.length === 0 ? t('value.no-features') : listText(features, locale),
    });
  };
}
