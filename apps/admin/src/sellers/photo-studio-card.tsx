'use client';

import { Badge, Banner, Card, DataList } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { CutoutModeBadge } from '../memberships/photo-studio.tsx';
import type { SellerMembership } from '../memberships/types.ts';
import { formatInstantInZone } from '../shared/format.ts';
import type { SellerPhotoStudio } from './photo-studio-types.ts';
import { dateFormat, numberFormat } from '../shared/intl.ts';

/** A `YYYY-MM-DD` Market day as a date; no zone shift (it is a calendar day, not an instant). */
const dayText = (day: string, locale: string): string =>
  dateFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

/**
 * "Photo studio" on the admin seller page (photo studio 3i; Plan tab, under Membership): what the
 * studio does for this seller. Read only: the seller's background removal (mode, monthly photos and
 * where it comes from: the plan or an open override) is memberships' answer, which the Membership
 * card above changes; the rest is catalog's: the Market's two switches, this month's count and what
 * became of the seller's photos. `studio` is null when it could not be read.
 */
export function PhotoStudioCard({
  studio,
  grant,
  showGrant,
  zone,
}: {
  readonly studio: SellerPhotoStudio | null;
  /** The membership's photo studio answer; null or absent when it could not be read. */
  readonly grant: SellerMembership['entitlements']['photoStudio'];
  /** False when the role cannot read memberships: the seller's own mode and quota rows are left out. */
  readonly showGrant: boolean;
  readonly zone: string;
}) {
  const t = useTranslations('sellers.photo-studio');
  const locale = useLocale();
  const number = (n: number) => numberFormat(locale, {}).format(n);
  if (studio === null) {
    return (
      <Card title={t('title')}>
        <p className="text-sm text-fg-muted">{t('unreadable')}</p>
      </Card>
    );
  }
  const { photos } = studio;
  const mode = grant?.value.cutoutMode ?? 'off';
  const limit = grant?.value.cutoutsPerMonth ?? 0;
  const rows = [
    {
      label: t('row.market'),
      value: (
        <Badge tone={studio.studioEnabled ? 'success' : 'neutral'}>
          {studio.studioEnabled ? t('market.on') : t('market.off')}
        </Badge>
      ),
    },
    {
      label: t('row.cutout-market'),
      value: (
        <Badge tone={studio.cutoutAvailable ? 'success' : 'neutral'}>
          {studio.cutoutAvailable ? t('market.on') : t('market.off')}
        </Badge>
      ),
    },
    ...(!showGrant
      ? []
      : [
          {
            label: t('row.cutout-seller'),
            value: (
              <span className="flex flex-wrap items-center gap-2">
                <CutoutModeBadge value={grant?.value ?? null} />
                {grant === null || grant === undefined || mode === 'off' ? null : (
                  <span>{t('per-month', { formatted: number(limit) })}</span>
                )}
                {grant?.source === 'override' ? (
                  <Badge tone="attention">
                    {t('override-until', { when: formatInstantInZone(grant.endsAt, locale, zone) })}
                  </Badge>
                ) : null}
              </span>
            ),
          },
          ...(mode === 'off'
            ? []
            : [
                {
                  label: t('row.used'),
                  value: t('used-value', {
                    used: number(studio.used),
                    limit: number(limit),
                    when: dayText(studio.resetsOn, locale),
                  }),
                },
              ]),
        ]),
    { label: t('row.photos'), value: number(photos.photos) },
    { label: t('row.studio'), value: number(photos.studio) },
    {
      label: t('row.original'),
      value:
        photos.originalForced > 0
          ? t('original-forced', {
              count: number(photos.original),
              forced: number(photos.originalForced),
            })
          : number(photos.original),
    },
    { label: t('row.processing'), value: number(photos.processing) },
    { label: t('row.failed'), value: number(photos.failed) },
    { label: t('row.waiting'), value: number(photos.waiting) },
  ];
  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-4">
        {showGrant && (grant === null || grant === undefined) ? (
          <Banner tone="attention">{t('grant-unreadable')}</Banner>
        ) : null}
        {!studio.studioEnabled ? <Banner tone="info">{t('studio-off')}</Banner> : null}
        {studio.studioEnabled && !studio.cutoutAvailable && mode !== 'off' ? (
          <Banner tone="info">{t('cutout-market-off')}</Banner>
        ) : null}
        {photos.failed > 0 ? (
          <Banner tone="attention">{t('failed-note', { count: photos.failed })}</Banner>
        ) : null}
        <DataList missing="-" rows={rows} />
        <p className="text-sm text-fg-muted">{t('change-hint')}</p>
      </div>
    </Card>
  );
}
