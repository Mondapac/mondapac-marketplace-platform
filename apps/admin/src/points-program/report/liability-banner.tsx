'use client';

import { Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatMinor } from '../../wallet/money.ts';
import { POINTS_REPORT_HREF, type PointsLiability } from './types.ts';

/** The warning once the points owed reach the level the admin set. */
export function LiabilityBanner({
  report,
  link = false,
}: {
  readonly report: PointsLiability;
  /** On another page than the report: the way to it. */
  readonly link?: boolean;
}) {
  const t = useTranslations('points-program.report');
  const locale = useLocale();
  const { passed, owedMinor, currency, alert } = report;
  if (passed !== true || owedMinor === null || alert.levelMinor === null) return null;
  return (
    <Banner tone="attention">
      <span>
        {t('passed', {
          owed: formatMinor(owedMinor, currency, locale),
          level: formatMinor(alert.levelMinor, currency, locale),
        })}
        {link ? (
          <>
            {' '}
            <a className="font-medium underline" href={POINTS_REPORT_HREF}>
              {t('open')}
            </a>
          </>
        ) : null}
      </span>
    </Banner>
  );
}
