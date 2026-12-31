'use client';

import { useTranslations } from 'next-intl';
import { useCallback } from 'react';
import { useFieldWords, wordKey } from '../shared/code-words.ts';

// Apart from audit-words.ts: the seller's Activity needs the names of the fields and not the words of
// every action, and a page is sent the texts of every file it reads (docs/design/panel-messages.md).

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
