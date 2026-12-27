import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';
import {
  OWN_MANAGE_PERMISSION,
  OWN_PATH,
  OWN_VIEW_PERMISSION,
  type OwnRead,
  type OwnRegistrations,
} from '../../../../src/tax/own-registration-types.ts';
import { TaxSettingsPanel } from '../../../../src/tax/settings-panel.tsx';
import {
  READINESS_CHECKS,
  TAX_SETTINGS_MANAGE_PERMISSION,
  TAX_SETTINGS_PATH,
  TAX_SETTINGS_VIEW_PERMISSION,
  type Counted,
  type Readiness,
  type TaxSettings,
} from '../../../../src/tax/settings-types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('tax-settings.title') };
}

export default async function TaxSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('tax-settings.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="tax-settings" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(TAX_SETTINGS_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('tax-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  // One read per check of the readiness list: a part that fails is a row that says so, not a lost page.
  const readCount = async ({
    id,
    path,
    permission,
    countOf,
  }: (typeof READINESS_CHECKS)[number]) => {
    const get = async (): Promise<Counted> => {
      if (!permissionKeys.includes(permission)) return 'no-access';
      const answer = await serverGet<unknown>(path);
      return answer.kind === 'ok' ? countOf(answer.body) : null;
    };
    return [id, await get()] as const;
  };
  const readOwn = async (): Promise<OwnRead> => {
    if (!permissionKeys.includes(OWN_VIEW_PERMISSION)) return 'no-access';
    const answer = await serverGet<OwnRegistrations>(OWN_PATH);
    return answer.kind === 'ok' ? answer.body : null;
  };
  const [read, own, ...counts] = await Promise.all([
    serverGet<TaxSettings>(TAX_SETTINGS_PATH),
    readOwn(),
    ...READINESS_CHECKS.map(readCount),
  ]);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('tax-settings.unavailable')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <TaxSettingsPanel
      initial={read.body}
      initialReadiness={Object.fromEntries(counts) as Readiness}
      initialOwn={own}
      canManage={permissionKeys.includes(TAX_SETTINGS_MANAGE_PERMISSION)}
      canManageOwn={permissionKeys.includes(OWN_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
