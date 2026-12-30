import { getTranslations } from 'next-intl/server';
import { AuthFrame } from '../../../src/auth/auth-frame.tsx';
import { StopRemindersForm } from '../../../src/auth/stop-reminders-form.tsx';

export async function generateMetadata() {
  const t = await getTranslations('identity.stop-reminders');
  return { title: t('page-title'), referrer: 'no-referrer' };
}

/** Where "Stop these reminders" of a reminder mail leads (seller sign-up journey PR 4.1). */
export default async function StopRemindersPage() {
  const t = await getTranslations('identity.stop-reminders');
  return (
    <AuthFrame title={t('title')}>
      <StopRemindersForm />
    </AuthFrame>
  );
}
