'use client';

import { useConfirm } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, type ReactNode } from 'react';

/** Things with no name of their own ("Remove the logo?"). */
export type RemovedThing = 'logo' | 'banner' | 'photo';

export interface Removal {
  /** The thing as the page names it, or one of the things with no name. */
  readonly what: { readonly name: string } | { readonly thing: RemovedThing };
  /** `save`: the form keeps the change until its Save. `list`: it leaves a list on the page. */
  readonly effect: 'save' | 'list';
  readonly onConfirm: () => void;
}

/**
 * Asks before something is taken out of a form (docs/design/delete-confirmation.md): "Remove
 * {name}?" and what happens next. Render `dialog` once in the component that asks.
 */
export function useConfirmRemove(): {
  readonly ask: (removal: Removal) => void;
  readonly dialog: ReactNode;
} {
  const t = useTranslations('confirm-remove');
  const { ask: open, dialog } = useConfirm();
  const ask = useCallback(
    ({ what, effect, onConfirm }: Removal) =>
      open({
        title: t('title', { name: 'name' in what ? what.name : t(`thing.${what.thing}`) }),
        body: t(`effect.${effect}`),
        confirmLabel: t('confirm'),
        cancelLabel: t('cancel'),
        onConfirm,
      }),
    [open, t],
  );
  return { ask, dialog };
}
