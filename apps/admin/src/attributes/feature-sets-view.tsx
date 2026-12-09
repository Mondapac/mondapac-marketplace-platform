'use client';

import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { FeatureSetsTab } from './feature-sets-tab.tsx';
import { FEATURE_SETS_PATH, attributePath, featureSetsPath } from './types.ts';

/**
 * The Feature sets page (Catalogue, after Attributes): every feature set of the Market with the
 * chosen set's groups and attributes. `?id=` names the open set, so a link or a reload opens the
 * same view. An admin with `catalog.attribute.edit` edits a set; any other admin sees it read-only.
 */
export function FeatureSetsView({
  canEdit,
  csrfToken,
  initialId,
}: {
  readonly canEdit: boolean;
  readonly csrfToken: string;
  /** The feature set the address names. */
  readonly initialId: string | null;
}) {
  const t = useTranslations('attributes');
  const [selected, setSelected] = useState<string | null>(initialId);

  useEffect(() => {
    const next = selected === null ? FEATURE_SETS_PATH : featureSetsPath(selected);
    if (`${window.location.pathname}${window.location.search}` !== next) {
      window.history.replaceState(null, '', next);
    }
  }, [selected]);

  return (
    <div className="mt-1 flex flex-col gap-4">
      {canEdit ? null : (
        <Banner tone="info" title={t('view-only.title')}>
          {t('view-only.body')}
        </Banner>
      )}
      <FeatureSetsTab
        canEdit={canEdit}
        csrfToken={csrfToken}
        selectedId={selected}
        onSelect={setSelected}
        onOpenAttribute={(id) => window.location.assign(attributePath(id))}
      />
    </div>
  );
}
