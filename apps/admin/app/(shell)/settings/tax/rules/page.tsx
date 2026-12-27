import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { SettingsShell } from '../../../../../src/server/settings-shell.tsx';
import { LawRulesPanel } from '../../../../../src/tax/law-rules-panel.tsx';
import {
  LAW_RULES_MANAGE_PERMISSION,
  LAW_RULES_PATH,
  LAW_RULES_VIEW_PERMISSION,
  type LawRules,
} from '../../../../../src/tax/law-rules-types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('law-rules.title') };
}

export default async function LawRulesPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('law-rules.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="law-rules" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(LAW_RULES_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('law-rules.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<LawRules>(LAW_RULES_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('law-rules.unavailable')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <LawRulesPanel
      initial={read.body}
      canManage={permissionKeys.includes(LAW_RULES_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
