import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { PreparingPage } from '../../../../src/server/preparing-page.tsx';
import { SetupUnavailable } from '../../../../src/server/setup-unavailable.tsx';
import { loadSetupPage } from '../../../../src/server/setup-page.ts';
import { landingHref } from '../../../../src/setup/steps.ts';

// The seller's own state decides where it leads: never prerendered or cached.
export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations('sellers');
  return { title: `${t('account.title')} – ${t('page.title-suffix')}` };
}

/** Shows nothing of its own: opens the first setup step that is not finished (sign-up 1.5). */
export default async function ContinueSetupPage() {
  const page = await loadSetupPage();
  if (page.kind === 'preparing') return <PreparingPage session={page.session} />;
  if (page.kind !== 'ok') return <SetupUnavailable />;
  redirect(landingHref(page.file));
}
