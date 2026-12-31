import { getTranslations } from 'next-intl/server';
import { AuthFrame } from '../../../src/auth/auth-frame.tsx';
import { SupportSession } from '../../../src/support/support-session.tsx';

export async function generateMetadata() {
  const t = await getTranslations('support-view.enter');
  return { title: t('page-title'), referrer: 'no-referrer', robots: 'noindex' };
}

export default async function SupportSessionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations('support-view.enter');
  const { closed } = await searchParams;
  return (
    <AuthFrame title={t('title')}>
      <SupportSession closed={closed === '1'} />
    </AuthFrame>
  );
}
