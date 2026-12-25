'use client';

import { Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../../api/client.ts';
import { DISCOUNTS_OPTIONS_PATH, newDiscountHref, type FormOptions } from '../types.ts';
import { FORM_GROUPS, isOffered } from './discount-form.ts';

const NONE_ON = { gifts: false, shopCustomerGroups: false, nearExpirySale: false };

/**
 * "New discount" of the Discounts page: asks what the discount does, grouped by its goal, and
 * opens the form for it. The type cannot change later, so it is asked first.
 */
export function NewDiscount() {
  const t = useTranslations('discounts');
  const tn = useTranslations('discounts.new');
  const [open, setOpen] = useState(false);
  // Some types have their own switch in the Market; until it is known to be on, no link.
  const [options, setOptions] = useState(NONE_ON);
  const show = () => {
    setOpen(true);
    void callApi<FormOptions>('GET', DISCOUNTS_OPTIONS_PATH).then((answer) => {
      setOptions(answer.ok ? answer.body : NONE_ON);
    });
  };
  return (
    <>
      <Button onClick={show}>{tn('action')}</Button>
      <Dialog
        open={open}
        size="form"
        title={tn('title')}
        onClose={() => setOpen(false)}
        actions={
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {t('dialog.cancel')}
          </Button>
        }
      >
        <div className="flex flex-col gap-5">
          <p className="text-fg-muted">{tn('body')}</p>
          {FORM_GROUPS.map(({ goal, types }) => (
            <section key={goal} aria-label={tn(`goal.${goal}`)} className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-fg">{tn(`goal.${goal}`)}</h3>
              <ul className="flex flex-col gap-2">
                {types
                  .filter((type) => isOffered(type, options))
                  .map((type) => (
                    <li key={type}>
                      <a
                        href={newDiscountHref(type)}
                        className="flex min-h-(--mp-size-control) flex-col rounded-md border border-line-input bg-surface px-3 py-2 hover:border-accent hover:bg-selected focus-visible:outline-2 focus-visible:outline-focus"
                      >
                        <span className="font-medium text-fg">{t(`type.${type}`)}</span>
                        <span className="text-sm text-fg-muted">{tn(`help.${type}`)}</span>
                      </a>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
      </Dialog>
    </>
  );
}
