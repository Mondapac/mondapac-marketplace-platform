import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ConnectionPanel } from '../../../../../src/connections/connection-panel.tsx';
import { connectionsPage } from '../../../../../src/connections/connections-page.tsx';
import { connectionService } from '../../../../../src/connections/services.ts';
import {
  connectionChangesOf,
  connectionPath,
  CONNECTIONS_MANAGE_PERMISSION,
} from '../../../../../src/connections/types.ts';
import { panelConfig } from '../../../../../src/server/config.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';

interface Props {
  readonly params: Promise<{ readonly service: string }>;
}

export async function generateMetadata({ params }: Props) {
  const { service } = await params;
  const t = await getTranslations('connections');
  return { title: connectionService(service) ? t(`service.${service}.name`) : t('title') };
}

/** Settings › Integrations › Connections › one service: its key, its test and its history. */
export default async function ConnectionPage({ params }: Props) {
  const { service } = await params;
  if (connectionService(service) === undefined) notFound();
  return connectionsPage(service, async (connections, { permissionKeys, csrfToken }) => {
    const connection = connections.find((row) => row.service === service);
    if (connection === undefined) notFound();
    const history = await serverGet<unknown>(connectionPath(service, 'history'));
    if (history.kind === 'signed-out') redirect('/session-ended');
    return (
      <ConnectionPanel
        initial={connection}
        initialHistory={history.kind === 'ok' ? connectionChangesOf(history.body) : null}
        marketName={panelConfig().marketName}
        canManage={permissionKeys.includes(CONNECTIONS_MANAGE_PERMISSION)}
        csrfToken={csrfToken}
      />
    );
  });
}
