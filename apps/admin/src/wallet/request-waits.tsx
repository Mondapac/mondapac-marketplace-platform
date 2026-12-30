'use client';

import { Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useLayoutEffect, useRef } from 'react';
import { shortInstantInZone } from '../shared/format.ts';
import { SETTLEMENTS_HREF, type CreditSettlement } from './types.ts';

/** What a dialog says once its request waits for a second admin; it takes the focus, the form is gone. */
export function RequestWaits({
  request,
  body,
  zone,
}: {
  readonly request: CreditSettlement;
  /** What did not happen yet, and who decides. */
  readonly body: string;
  /** The IANA zone the expiry is shown in (ADR-0005). */
  readonly zone: string;
}) {
  const t = useTranslations('wallet');
  const locale = useLocale();
  const ref = useRef<HTMLDivElement>(null);
  // In the step that shows it: a later effect would leave the admin without focus till then.
  useLayoutEffect(() => ref.current?.focus(), []);
  return (
    <div ref={ref} tabIndex={-1} className="flex flex-col gap-4 outline-none">
      <Banner tone="info" title={t('settle.waits.title')}>
        {body}
      </Banner>
      {request.expiresAt === null ? null : (
        <p>
          {t('settle.waits.expires', {
            when: shortInstantInZone(request.expiresAt, locale, zone),
          })}
        </p>
      )}
      <p>
        <WaitingRequestsLink />
      </p>
    </div>
  );
}

export function WaitingRequestsLink() {
  const t = useTranslations('wallet');
  return (
    <a className="font-medium text-link underline" href={SETTLEMENTS_HREF}>
      {t('settlements.open')}
    </a>
  );
}
