'use client';

import { Badge } from '@mondapac/ui';
import { useTranslations } from 'next-intl';

/**
 * Why a product's food facts are in the Diet review queue: one chip per reason. A legal claim, a
 * high-risk allergen and a label or buyer report take the attention tone, the rest neutral; the
 * text is always there, so the tone is never the only signal.
 */
const ATTENTION = new Set(['legal-claim', 'high-risk-allergen', 'buyer-report', 'label-mismatch']);

export function DietReasonChips({ reasons }: { readonly reasons: readonly string[] }) {
  const t = useTranslations('diet-review.reason');
  if (reasons.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-wrap gap-1 p-0" aria-label={t('label')}>
      {reasons.map((code) => (
        <li key={code}>
          <Badge tone={ATTENTION.has(code) ? 'attention' : 'neutral'}>
            {t.has(code) ? t(code) : code}
          </Badge>
        </li>
      ))}
    </ul>
  );
}
