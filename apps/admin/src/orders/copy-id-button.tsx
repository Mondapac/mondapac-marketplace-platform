'use client';

import { IconButton } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/**
 * A small icon button that copies a full id (a GUID) so it never has to be shown as text. `label`
 * says which id ("Copy seller ID"); the result is announced to screen readers and shown as the
 * tooltip text, so the layout does not move.
 */
export function CopyIdButton({ id, label }: { readonly id: string; readonly label: string }) {
  const t = useTranslations('orders.detail');
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  async function copy() {
    try {
      await navigator.clipboard.writeText(id);
      setState('copied');
    } catch {
      setState('failed');
    }
  }
  return (
    <span className="inline-flex items-center">
      <IconButton icon="clipboard" label={label} onClick={() => void copy()} />
      <span role="status" className="sr-only">
        {state === 'copied' ? t('copied') : state === 'failed' ? t('copy-failed') : ''}
      </span>
    </span>
  );
}
