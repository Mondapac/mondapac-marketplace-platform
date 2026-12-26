import { getTranslations } from 'next-intl/server';
import { AuthFrame } from '../../../src/auth/auth-frame.tsx';
import { SignUpForm } from '../../../src/auth/sign-up-form.tsx';
import { openSellerSignUp } from '../../../src/server/seller-sign-up.ts';

export async function generateMetadata() {
  const [t, rules] = await Promise.all([getTranslations('identity.sign-up'), openSellerSignUp()]);
  return { title: rules === null ? t('closed.page-title') : t('page-title') };
}

export default async function SignUpPage() {
  const [t, rules] = await Promise.all([getTranslations('identity.sign-up'), openSellerSignUp()]);
  return (
    <AuthFrame title={rules === null ? t('closed.title') : t('title')}>
      <SignUpForm open={rules !== null} />
    </AuthFrame>
  );
}
