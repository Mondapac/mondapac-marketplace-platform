'use client';

import { Card, SidePanel } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatInstantInZone } from '../shared/format.ts';
import type { SellerProgram } from './types.ts';
import { OpenBadge, SellerTermsSummary } from './words.tsx';

/** The published versions of the terms, the newest first; the API gives the last 50. */
export function SellerTermsHistory({
  program,
  zone,
  onClose,
}: {
  readonly program: SellerProgram;
  readonly zone: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('seller-referral.history');
  const locale = useLocale();
  const oldest = program.versions.at(-1);
  return (
    <SidePanel open onClose={onClose} title={t('title')} closeLabel={t('close')}>
      <div className="flex flex-col gap-4">
        <p className="text-fg-muted">{t('body')}</p>
        {program.versions.map((one) => (
          <Card key={one.version} title={t('version', { version: one.version })}>
            <div className="flex flex-wrap items-center gap-2">
              <OpenBadge open={one.open} />
              <span className="text-sm text-fg-muted">
                {t('published', { when: formatInstantInZone(one.publishedAt, locale, zone) })}
              </span>
            </div>
            <SellerTermsSummary terms={one} currency={program.currency} />
          </Card>
        ))}
        {oldest !== undefined && oldest.version > 1 ? (
          <p className="text-sm text-fg-muted">{t('older')}</p>
        ) : null}
      </div>
    </SidePanel>
  );
}
