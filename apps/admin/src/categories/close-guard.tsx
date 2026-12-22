'use client';

import { Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';

/**
 * A dialog with text typed into it asks before it closes (Escape, the backdrop, Cancel): what was
 * written is lost otherwise. `dirty` says whether something was typed; the guard never asks for an
 * untouched form. Render `dialog` beside the dialog it guards and close through `requestClose`.
 */
export function useCloseGuard(
  dirty: boolean,
  onClose: () => void,
): { readonly requestClose: () => void; readonly dialog: ReactNode } {
  const t = useTranslations('categories.close-guard');
  const [asking, setAsking] = useState(false);
  const requestClose = () => {
    if (dirty) setAsking(true);
    else onClose();
  };
  const dialog = asking ? (
    <Dialog
      open
      title={t('title')}
      onClose={() => setAsking(false)}
      actions={
        <>
          <Button variant="secondary" onClick={() => setAsking(false)}>
            {t('keep')}
          </Button>
          <Button variant="destructive-solid" onClick={onClose}>
            {t('discard')}
          </Button>
        </>
      }
    >
      <p className="m-0">{t('body')}</p>
    </Dialog>
  ) : null;
  return { requestClose, dialog };
}
