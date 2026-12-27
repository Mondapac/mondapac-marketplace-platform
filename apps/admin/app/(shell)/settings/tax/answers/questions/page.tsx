import { LoadError, NoAccess } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { requireSession } from '../../../../../../src/server/session.ts';
import { SettingsShell } from '../../../../../../src/server/settings-shell.tsx';
import { ANSWERS_VIEW_PERMISSION } from '../../../../../../src/tax/answers-types.ts';
import { QuestionList } from '../../../../../../src/tax/question-list.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('tax-answers.questions.title') };
}

/** The printable question list for the tax adviser (Adviser answers, Print question list). */
export default async function TaxQuestionsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('tax-answers.title');
  return (
    <SettingsShell session={gate.session} linkId="tax-answers" title={title}>
      {gate.session.permissionKeys.includes(ANSWERS_VIEW_PERMISSION) ? (
        <QuestionList />
      ) : (
        <NoAccess
          title={t('settings.no-access-title')}
          body={t('settings.no-access-needs', {
            page: title,
            permission: t('tax-answers.permission-view'),
          })}
          backHref="/"
          backLabel={t('settings.back-home')}
        />
      )}
    </SettingsShell>
  );
}
