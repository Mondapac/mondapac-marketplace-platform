import { LoadError } from '@mondapac/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { PreparingPage } from '../../../../src/server/preparing-page.tsx';
import { SellerShell } from '../../../../src/server/seller-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { loadSetupPage } from '../../../../src/server/setup-page.ts';
import { activityName } from '../../../../src/setup/activity-name.ts';
import type { ActivityChoices, MyActivities } from '../../../../src/setup/types.ts';
import { ReviewSubmit, type ReviewActivities } from '../../../../src/setup/review-submit.tsx';

// Personal data: never prerendered or cached.
export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations('sellers');
  return { title: `${t('submit.title')} – ${t('page.title-suffix')}` };
}

export default async function ReviewPage() {
  const page = await loadSetupPage();
  const [t, locale, choices, mine] = await Promise.all([
    getTranslations(),
    getLocale(),
    serverGet<ActivityChoices>('catalog/own/business-activities'),
    serverGet<MyActivities>('sellers/my-file/activities'),
  ]);
  if (page.kind === 'preparing') return <PreparingPage session={page.session} />;
  if (page.kind !== 'ok') {
    return <LoadError message={t('sellers.page.unavailable')} retryLabel={t('load.retry')} />;
  }
  // The seller's request, else what an admin assigned. A failed load hides the rows, not the page.
  let activities: ReviewActivities | null = null;
  if (choices.kind === 'ok' && mine.kind === 'ok') {
    const nameOf = (id: string): string => {
      const choice = choices.body.items.find((item) => item.id === id);
      return choice === undefined ? id : activityName(choice, locale, choices.body.defaultLocale);
    };
    const main = mine.body.requested?.mainActivityId ?? mine.body.assigned.mainActivityId;
    const extras = mine.body.requested?.extraActivityIds ?? mine.body.assigned.extraActivityIds;
    activities = { main: main === null ? null : nameOf(main), extras: extras.map(nameOf) };
  }
  return (
    <SellerShell session={page.session} activeId="s_setup" title={t('nav.setup')}>
      <ReviewSubmit
        file={page.file}
        descriptors={page.descriptors}
        csrfToken={page.session.csrfToken}
        activities={activities}
      />
    </SellerShell>
  );
}
