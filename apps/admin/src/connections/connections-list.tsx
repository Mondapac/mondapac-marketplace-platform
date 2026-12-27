'use client';

import { CARD_TABLE, SettingsPage, SettingsViewOnlyBanner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { ConnectionStatus, useLastCheck } from './connection-status.tsx';
import { connectionService } from './services.ts';
import { connectionHref, type Connection } from './types.ts';

const LINK =
  'font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus wrap-anywhere';

/** Whether the service is on, with a link to the page that has its switch. */
export function ConnectionInUse({ connection }: { readonly connection: Connection }) {
  const t = useTranslations('connections');
  const href = connectionService(connection.service)?.switchHref;
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span>{t(`in-use.${connection.inUse}`)}</span>
      {href === undefined ? null : (
        <a className={LINK} href={href}>
          {t(`service.${connection.service}.switch-page`)}
        </a>
      )}
    </span>
  );
}

/**
 * Settings › Integrations › Connections: every outside service whose key an admin keeps in the panel,
 * with its status. The number of services is fixed in code and small, so it is a plain table; on a
 * phone each service is a card.
 */
export function ConnectionsList({
  connections,
  canManage,
}: {
  readonly connections: readonly Connection[];
  readonly canManage: boolean;
}) {
  const t = useTranslations('connections');
  const lastCheck = useLastCheck();
  const head = 'px-4 py-3 text-start font-medium';
  return (
    <SettingsPage
      title={t('title')}
      banner={
        canManage ? undefined : (
          <SettingsViewOnlyBanner title={t('view-only.title')}>
            {t('view-only.body')}
          </SettingsViewOnlyBanner>
        )
      }
    >
      <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{t('title')}</caption>
          <thead className={CARD_TABLE.head}>
            <tr>
              {(['service', 'status', 'last-check', 'in-use'] as const).map((column) => (
                <th key={column} scope="col" className={head}>
                  {t(`column.${column}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={CARD_TABLE.body}>
            {connections.map((connection) => {
              const name = t(`service.${connection.service}.name`);
              return (
                <tr key={connection.service} className={CARD_TABLE.row}>
                  <td className={CARD_TABLE.cell}>
                    <a className={LINK} href={connectionHref(connection.service)}>
                      {name}
                    </a>
                  </td>
                  <td className={CARD_TABLE.corner}>
                    <ConnectionStatus connection={connection} />
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('column.last-check')}>
                    <span>{lastCheck(connection, name)}</span>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('column.in-use')}>
                    <ConnectionInUse connection={connection} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SettingsPage>
  );
}
