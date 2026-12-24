'use client';

import { useTranslations } from 'next-intl';
import { useCallback } from 'react';

/** The reason codes the bulk route gives for a row it left alone, and the message of each. */
const REASONS: Readonly<Record<string, string>> = {
  'brand.not-draft': 'not-draft',
  'brand.already-archived': 'archived',
  'brand.archived': 'archived',
  'brand.merge-into-itself': 'itself',
  'brand.merge-source-archived': 'archived',
  'brand.alias-taken': 'alias-taken',
  'brand.products-choice-required': 'products-choice',
};

/** The sentence for the rows a bulk decision on brands left alone for one reason code. */
export function useBulkReason(): (code: string, count: number) => string | null {
  const t = useTranslations('brands.bulk.reason-text');
  return useCallback(
    (code, count) => {
      const key = REASONS[code];
      return key === undefined ? null : t(key, { count });
    },
    [t],
  );
}
