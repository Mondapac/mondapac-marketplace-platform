import { getTranslations } from 'next-intl/server';
import { loadInviteProgram } from '../../../../src/server/invite-program.ts';
import { SetupStepPage } from '../../../../src/server/setup-step-page.tsx';
import { fixOf } from '../../../../src/setup/asked-changes.ts';
import { BusinessForm } from '../../../../src/setup/business-form.tsx';

export async function generateMetadata() {
  const t = await getTranslations('sellers');
  return { title: `${t('steps.business')} – ${t('page.title-suffix')}` };
}

export default async function BusinessDetailsPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly fix?: string | string[] }>;
}) {
  const [{ fix }, invite] = await Promise.all([searchParams, loadInviteProgram()]);
  return (
    <SetupStepPage step="business">
      {({ file, descriptors, session }) => (
        <BusinessForm
          file={file}
          descriptors={descriptors}
          csrfToken={session.csrfToken}
          signInEmail={session.email}
          fix={fixOf(fix)}
          invite={invite}
        />
      )}
    </SetupStepPage>
  );
}
