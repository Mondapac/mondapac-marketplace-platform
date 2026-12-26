'use client';

import { LinkButton } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';

/**
 * What stands in the place of a sign-up step while the Market takes no new sellers (seller sign-up
 * journey PR 0.4). `takeFocus`: sign-up closed while the step was open.
 */
export function SignUpClosed({ takeFocus }: { readonly takeFocus: boolean }) {
  const t = useTranslations('identity.sign-up.closed');
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (takeFocus) ref.current?.focus();
  }, [takeFocus]);
  return (
    <div className="flex flex-col gap-5">
      <p ref={ref} tabIndex={-1} className="text-sm text-fg-secondary outline-none">
        {t('body')}
      </p>
      <p className="text-sm text-fg-secondary">{t('existing')}</p>
      <LinkButton href="/sign-in" className="w-full">
        {t('action')}
      </LinkButton>
    </div>
  );
}
