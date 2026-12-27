import 'server-only';
import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { serverGet } from '../server/server-fetch.ts';
import { requireSession, type AdminSession } from '../server/session.ts';
import { SettingsShell } from '../server/settings-shell.tsx';
import {
  CONNECTIONS_PATH,
  CONNECTIONS_VIEW_PERMISSION,
  connectionsOf,
  type Connection,
} from './types.ts';

/** The shell, the permission and the read that both Connections pages share. */
export async function connectionsPage(
  service: string | null,
  body: (
    connections: readonly Connection[],
    session: AdminSession,
  ) => ReactNode | Promise<ReactNode>,
): Promise<ReactNode> {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t(service === null ? 'connections.title' : `connections.service.${service}.name`);
  const shell = (content: ReactNode) => (
    <SettingsShell
      session={gate.session}
      linkId="connections"
      title={title}
      nested={service !== null}
    >
      {content}
    </SettingsShell>
  );
  if (!gate.session.permissionKeys.includes(CONNECTIONS_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: t('connections.title'),
          permission: t('connections.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<unknown>(CONNECTIONS_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const connections = read.kind === 'ok' ? connectionsOf(read.body) : null;
  if (connections === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('connections.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(await body(connections, gate.session));
}
