import { safeReturnTo } from '@mondapac/panel-server/return-to';
import { getTranslations } from 'next-intl/server';
import { AuthFrame } from '../../../src/auth/auth-frame.tsx';
import { SignInFlow, type SignInNotice } from '../../../src/auth/sign-in-flow.tsx';
import { panelConfig } from '../../../src/server/config.ts';

const NOTICES: readonly SignInNotice[] = ['session-ended', 'signed-out'];

export async function generateMetadata() {
  const t = await getTranslations('identity.sign-in');
  return { title: t('page-title') };
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations('identity.sign-in');
  const { notice, next } = await searchParams;
  const shown = NOTICES.find((candidate) => candidate === notice) ?? null;
  return (
    <AuthFrame title={t('title')}>
      <SignInFlow
        notice={shown}
        supportEmail={panelConfig().supportEmail}
        returnTo={safeReturnTo(next)}
      />
    </AuthFrame>
  );
}
