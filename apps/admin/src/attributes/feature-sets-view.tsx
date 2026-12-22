'use client';

import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { FeatureSetsTab } from './feature-sets-tab.tsx';

/**
 * The Feature sets page (Catalogue, after Attributes): every feature set of the Market, full
 * width. A row opens the set's own page; an old `?id=` link is passed on to it.
 */
export function FeatureSetsView({
  canEdit,
  initialId,
  csrfToken,
}: {
  readonly canEdit: boolean;
  /** The feature set an old `?id=` address names. */
  readonly initialId: string | null;
  readonly csrfToken: string;
}) {
  const t = useTranslations('attributes');
  return (
    <div className="mt-1 flex flex-col gap-4">
      {canEdit ? null : (
        <Banner tone="info" title={t('view-only.title')}>
          {t('view-only.body')}
        </Banner>
      )}
      <FeatureSetsTab legacyId={initialId} canEdit={canEdit} csrfToken={csrfToken} />
    </div>
  );
}
