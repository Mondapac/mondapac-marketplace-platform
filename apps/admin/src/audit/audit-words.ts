'use client';

import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { useFieldWords, wordKey } from '../shared/code-words.ts';
import { actionWords } from '../sellers/activity/activity-types.ts';

// The words of an audit row (docs/design/panel-languages.md): what was done, to what, and which
// field. The API's contract test fails for an action, a target type or a field without them; a code
// the panel does not know yet (an API one release ahead, an old row) is spelled out.

/** What was done: "Changed a seller's commission". */
export function useAuditActionWords(): (action: string) => string {
  const t = useTranslations('code-words.action');
  return useCallback(
    (action: string) =>
      t.has(action as 'sellers.store-hours.changed')
        ? t(action as 'sellers.store-hours.changed')
        : actionWords(action),
    [t],
  );
}

/** What it was done to: "Payout hold". */
export function useAuditTargetWords(): (targetType: string) => string {
  const t = useTranslations('code-words.target-type');
  return useCallback(
    (targetType: string) =>
      t.has(targetType as 'sellers.seller')
        ? t(targetType as 'sellers.seller')
        : actionWords(targetType),
    [t],
  );
}

/**
 * The name of a changed field: the audit log's own words, else those the panel's settings pages
 * share. The own ones stand apart so that the other pages do not carry them.
 */
export function useAuditFieldWords(): (field: string) => string {
  const t = useTranslations('code-words.audit-field');
  const shared = useFieldWords();
  return useCallback(
    (field: string) => {
      const key = wordKey(field) as 'rate-bps';
      return t.has(key) ? t(key) : shared(field);
    },
    [t, shared],
  );
}
