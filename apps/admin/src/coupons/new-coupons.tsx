'use client';

import { Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { newPromotionHref } from '../promotions/types.ts';

/** The two promotions that make codes; the form of each also takes a customer group. */
const TYPES = ['CART_CODE', 'BATCH_CODE'] as const;

/** "New coupons": one code for everybody or many codes, then the form of that promotion. */
export function NewCoupons() {
  const t = useTranslations('coupons.new');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>{t('action')}</Button>
      <Dialog
        open={open}
        title={t('title')}
        onClose={() => setOpen(false)}
        actions={
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {t('close')}
          </Button>
        }
      >
        <ul className="flex flex-col gap-2">
          {TYPES.map((type) => (
            <li key={type}>
              <a
                href={newPromotionHref(type)}
                className="flex min-h-(--mp-size-control) flex-col rounded-md border border-line-input bg-surface px-3 py-2 hover:border-accent hover:bg-selected focus-visible:outline-2 focus-visible:outline-focus"
              >
                <span className="font-medium text-fg">{t(`type.${type}`)}</span>
                <span className="text-sm text-fg-muted">{t(`help.${type}`)}</span>
              </a>
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  );
}
