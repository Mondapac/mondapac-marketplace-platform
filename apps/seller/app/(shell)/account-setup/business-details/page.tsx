import { getTranslations } from 'next-intl/server';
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
  const { fix } = await searchParams;
  return (
    <SetupStepPage step="business">
      {({ file, descriptors, session }) => (
        <BusinessForm
          file={file}
          descriptors={descriptors}
          csrfToken={session.csrfToken}
          signInEmail={session.email}
          fix={fixOf(fix)}
        />
      )}
    </SetupStepPage>
  );
}
