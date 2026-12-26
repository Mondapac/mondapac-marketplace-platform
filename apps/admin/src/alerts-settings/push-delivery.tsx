'use client';

import { Badge, Banner, SettingRow, SettingsSection, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { usePanelFormat } from '../shared/use-panel-format.ts';
import type { PushDelivery, PushServiceDelivery } from './push-delivery-types.ts';

/** What the badge says: the alert, else what the last day's requests show. */
function statusOf({ alert, sent, refused, failed }: PushServiceDelivery): {
  readonly key: 'refused' | 'no-answer' | 'working' | 'not-delivered' | 'idle';
  readonly tone: BadgeTone;
} {
  if (alert !== null) return { key: alert.reason, tone: 'critical' };
  if (sent > 0) return { key: 'working', tone: 'success' };
  if (refused + failed > 0) return { key: 'not-delivered', tone: 'attention' };
  return { key: 'idle', tone: 'neutral' };
}

/**
 * How the sellers' phone notifications of the last day went, by push service: where the admin's
 * alert about them leads. Read only; `delivery` is null when it could not be read, which never
 * stops the settings above it.
 */
export function PushDeliverySection({ delivery }: { readonly delivery: PushDelivery | null }) {
  const t = useTranslations('order-alerts-settings.delivery');
  const format = usePanelFormat();
  return (
    <SettingsSection
      title={t('title')}
      description={t('help', { hours: delivery === null ? 24 : delivery.hours })}
    >
      {delivery === null ? (
        <div className="px-5 py-4">
          <Banner tone="attention">{t('load-failed')}</Banner>
        </div>
      ) : (
        <>
          {delivery.ready ? null : (
            <div className="px-5 py-4">
              <Banner tone="attention" title={t('no-key.title')}>
                {t('no-key.body')}
              </Banner>
            </div>
          )}
          {delivery.services.map((row) => {
            const status = statusOf(row);
            return (
              <SettingRow
                key={row.service}
                plain
                settingId={`push-delivery-${row.service}`}
                label={t(`service.${row.service}`)}
                help={t(`phones.${row.service}`)}
              >
                <div className="flex flex-col items-start gap-1 text-sm">
                  <Badge tone={status.tone}>{t(`status.${status.key}`)}</Badge>
                  {row.alert === null ? null : (
                    <p className="text-fg">
                      {t(`action.${row.alert.reason}`, {
                        since: format.dateTime(new Date(row.alert.since), {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        }),
                      })}
                    </p>
                  )}
                  {status.key === 'idle' ? null : (
                    <p className="text-fg-muted">
                      {t('counts', { sent: row.sent, refused: row.refused, failed: row.failed })}
                    </p>
                  )}
                </div>
              </SettingRow>
            );
          })}
        </>
      )}
    </SettingsSection>
  );
}
