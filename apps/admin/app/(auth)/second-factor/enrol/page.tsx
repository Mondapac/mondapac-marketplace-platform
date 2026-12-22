import { getTranslations } from 'next-intl/server';
import { AuthFrame } from '../../../../src/auth/auth-frame.tsx';
import { SecondFactorEnrolmentFlow } from '../../../../src/auth/second-factor-enrolment-flow.tsx';

export async function generateMetadata() {
  const t = await getTranslations('identity.enrol');
  return { title: t('page-title'), referrer: 'no-referrer' };
}

export default async function SecondFactorEnrolmentPage() {
  const t = await getTranslations('identity.enrol');
  return (
    <AuthFrame title={t('title')}>
      <SecondFactorEnrolmentFlow />
    </AuthFrame>
  );
}
