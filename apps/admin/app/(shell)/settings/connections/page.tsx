import { getTranslations } from 'next-intl/server';
import { ConnectionsList } from '../../../../src/connections/connections-list.tsx';
import { connectionsPage } from '../../../../src/connections/connections-page.tsx';
import { CONNECTIONS_MANAGE_PERMISSION } from '../../../../src/connections/types.ts';

export async function generateMetadata() {
  const t = await getTranslations('connections');
  return { title: t('title') };
}

/** Settings › Integrations › Connections: the outside services and the state of their keys. */
export default function ConnectionsPage() {
  return connectionsPage(null, async (connections, { permissionKeys }) => (
    <ConnectionsList
      connections={connections}
      canManage={permissionKeys.includes(CONNECTIONS_MANAGE_PERMISSION)}
    />
  ));
}
