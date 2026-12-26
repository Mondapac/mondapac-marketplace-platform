import { getTranslations } from 'next-intl/server';
import { AuthFrame } from '../../../../src/auth/auth-frame.tsx';
import { SignUpCode } from '../../../../src/auth/sign-up-code.tsx';
import { openSellerSignUp } from '../../../../src/server/seller-sign-up.ts';

export async function generateMetadata() {
  const [t, rules] = await Promise.all([getTranslations('identity.sign-up'), openSellerSignUp()]);
  return {
    title: rules === null ? t('closed.page-title') : t('code.page-title'),
    referrer: 'no-referrer',
  };
}

/**
 * The code, then the password, of a new seller account (ADR-0071 decision 6). The public page and
 * `/sign-up` open it with a one-time reference in the URL fragment.
 */
export default async function SignUpCodePage() {
  const [t, rules] = await Promise.all([getTranslations('identity.sign-up'), openSellerSignUp()]);
  return (
    <AuthFrame title={rules === null ? t('closed.title') : t('title')}>
      <SignUpCode rules={rules} />
    </AuthFrame>
  );
}
