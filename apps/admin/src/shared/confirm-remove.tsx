'use client';

import { useConfirm } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, type ReactNode } from 'react';

/** Things with no name of their own ("Remove the picture?"). */
export type RemovedThing =
  | 'picture'
  | 'phone-picture'
  | 'designed-picture'
  | 'banner'
  | 'link'
  | 'logo'
  | 'header'
  | 'icon'
  | 'item'
  | 'row'
  | 'synonym'
  | 'value';

export interface Removal {
  /** The thing as the page names it, or one of the things with no name. */
  readonly what: { readonly name: string } | { readonly thing: RemovedThing };
  /**
   * `publish`: the page has a draft that buyers see only after Publish.
   * `save`: the form or window keeps the change until its Save.
   */
  readonly effect: 'publish' | 'save';
  /** The page offers Undo after the removal. */
  readonly undo?: boolean;
  readonly onConfirm: () => void;
}

/**
 * Asks before something is taken out of a draft or a form (docs/design/delete-confirmation.md):
 * "Remove {name}?" and what happens next. Render `dialog` once in the component that asks.
 */
export function useConfirmRemove(): {
  readonly ask: (removal: Removal) => void;
  readonly dialog: ReactNode;
} {
  const t = useTranslations('confirm-remove');
  const { ask: open, dialog } = useConfirm();
  const ask = useCallback(
    ({ what, effect, undo = false, onConfirm }: Removal) =>
      open({
        title: t('title', { name: 'name' in what ? what.name : t(`thing.${what.thing}`) }),
        body: (
          <p className="m-0">
            {t(`effect.${effect}`)}
            {undo ? ` ${t('undo')}` : null}
          </p>
        ),
        confirmLabel: t('confirm'),
        cancelLabel: t('cancel'),
        onConfirm,
      }),
    [open, t],
  );
  return { ask, dialog };
}
