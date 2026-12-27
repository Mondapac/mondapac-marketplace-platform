import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { SettingsShell } from '../../../../../src/server/settings-shell.tsx';
import { AnswersPanel } from '../../../../../src/tax/answers-panel.tsx';
import {
  ANSWERS_MANAGE_PERMISSION,
  ANSWERS_PATH,
  ANSWERS_VIEW_PERMISSION,
  type AdviserAnswers,
} from '../../../../../src/tax/answers-types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('tax-answers.title') };
}

export default async function TaxAnswersPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('tax-answers.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="tax-answers" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(ANSWERS_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('tax-answers.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<AdviserAnswers>(ANSWERS_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('tax-answers.unavailable')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <AnswersPanel
      initial={read.body}
      canManage={permissionKeys.includes(ANSWERS_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
