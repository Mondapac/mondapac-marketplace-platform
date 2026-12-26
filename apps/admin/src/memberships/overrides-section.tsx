'use client';

import { Banner, Button, CARD_TABLE, EmptyState, SettingsSection, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { formatInstantInZone } from '../shared/format.ts';
import { EndOverrideDialog } from './end-override-dialog.tsx';
import { usePhotoSummary } from './photo-studio.tsx';
import {
  ASSISTANT_KEY,
  OVERRIDES_PATH,
  PHOTO_STUDIO_KEY,
  type AssistantValue,
  type Override,
  type Overrides,
  type PhotoStudioValue,
} from './types.ts';
import { useValueSummary } from './value-cells.tsx';

/** The overrides of the keys this page knows, the soonest to end first (as the API sends them). */
const knownOverrides = (list: Overrides): readonly Override[] =>
  list.overrides.filter(
    (o) => o.entitlementKey === ASSISTANT_KEY || o.entitlementKey === PHOTO_STUDIO_KEY,
  );

/**
 * The overrides that are open now across the Market, on Memberships › Plans. A new one is given on
 * the seller's page. Without the manage key the list is read-only.
 */
export function OverridesSection({
  initial,
  canManage,
  csrfToken,
  zone,
}: {
  /** null when they could not be read. */
  readonly initial: Overrides | null;
  readonly canManage: boolean;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('memberships');
  const locale = useLocale();
  const summary = useValueSummary();
  const photoSummary = usePhotoSummary();
  const [overrides, setOverrides] = useState(initial);
  const [ending, setEnding] = useState<Override | null>(null);

  /** What an override gives, in the words of its key. */
  const gives = (row: Override): string =>
    row.entitlementKey === PHOTO_STUDIO_KEY
      ? photoSummary(row.value as PhotoStudioValue | null)
      : summary(row.value as AssistantValue | null);

  async function reread() {
    const fresh = await callApi<Overrides>('GET', OVERRIDES_PATH);
    if (fresh.ok) setOverrides(fresh.body);
    else if (fresh.failure.status === 401) window.location.assign('/session-ended');
  }

  return (
    <>
      <SettingsSection title={t('overrides.section')} description={t('overrides.intro')}>
        {overrides === null ? (
          <div className="p-5">
            <Banner tone="critical">{t('overrides.unavailable')}</Banner>
          </div>
        ) : knownOverrides(overrides).length === 0 ? (
          <div className="p-5">
            <EmptyState icon="users" size="compact" title={t('overrides.empty')} />
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <table className={CARD_TABLE.table}>
              <caption className="sr-only">{t('overrides.section')}</caption>
              <thead className={CARD_TABLE.head}>
                <tr>
                  {(['seller', 'for', 'gives', 'ends', 'reason'] as const).map((col) => (
                    <th key={col} scope="col" className="whitespace-nowrap px-4 py-3 font-medium">
                      {t(`overrides.col.${col}`)}
                    </th>
                  ))}
                  {canManage ? (
                    <th scope="col" className={`${CARD_TABLE.actionsHead} lg:w-auto!`}>
                      <span className="sr-only">{t('col.actions')}</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className={CARD_TABLE.body}>
                {knownOverrides(overrides).map((row) => (
                  <tr key={row.id} className={CARD_TABLE.row}>
                    <td className={`${CARD_TABLE.cell} min-w-0`}>
                      <a
                        className="font-medium wrap-anywhere text-link underline"
                        href={`/sellers/${row.sellerId}`}
                      >
                        <bdi>{row.storeName ?? t('unnamed-seller')}</bdi>
                      </a>
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('overrides.col.for')}>
                      {t(
                        row.entitlementKey === PHOTO_STUDIO_KEY
                          ? 'overrides.photo'
                          : 'overrides.assistant',
                      )}
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('overrides.col.gives')}>
                      {gives(row)}
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('overrides.col.ends')}>
                      {formatInstantInZone(row.endsAt, locale, zone)}
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('overrides.col.reason')}>
                      <span className="wrap-anywhere">
                        <bdi>{row.reason}</bdi>
                      </span>
                    </td>
                    {canManage ? (
                      <td className={`${CARD_TABLE.actions} whitespace-nowrap lg:w-auto!`}>
                        <Button
                          variant="destructive"
                          aria-label={t('override.end-label', {
                            seller: row.storeName ?? t('unnamed-seller'),
                          })}
                          onClick={() => setEnding(row)}
                        >
                          {t('override.end')}
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SettingsSection>
      {canManage ? (
        <EndOverrideDialog
          override={ending}
          csrfToken={csrfToken}
          onClose={() => setEnding(null)}
          onEnded={(ended) => {
            setOverrides((list) =>
              list === null ? list : { overrides: list.overrides.filter((o) => o.id !== ended.id) },
            );
            setEnding(null);
            toast.success(t('override.ended'));
          }}
          onStale={reread}
        />
      ) : null}
    </>
  );
}
