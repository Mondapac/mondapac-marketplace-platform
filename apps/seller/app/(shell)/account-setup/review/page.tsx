import { LoadError } from '@mondapac/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { PreparingPage } from '../../../../src/server/preparing-page.tsx';
import { SetupFrame } from '../../../../src/server/setup-frame.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { loadSetupPage } from '../../../../src/server/setup-page.ts';
import { loadSubmitDocuments } from '../../../../src/server/submit-documents.ts';
import { activityName } from '../../../../src/setup/activity-name.ts';
import type { ActivityChoices, MyActivities } from '../../../../src/setup/types.ts';
import { ReviewSubmit, type ReviewActivities } from '../../../../src/setup/review-submit.tsx';
import { isSubmittable } from '../../../../src/setup/step-states.ts';

// Personal data: never prerendered or cached.
export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const [t, page] = await Promise.all([getTranslations('sellers'), loadSetupPage()]);
  const sent = page.kind === 'ok' && page.file.status === 'awaiting-review';
  return {
    title: `${t(sent ? 'waiting.sent.title' : 'steps.review')} – ${t('page.title-suffix')}`,
  };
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
  // The seller's own choice: what the application needs. A failed load costs the names, not the page.
  let activities: ReviewActivities | null = null;
  if (choices.kind === 'ok' && mine.kind === 'ok') {
    const nameOf = (id: string): string => {
      const choice = choices.body.items.find((item) => item.id === id);
      return choice === undefined ? id : activityName(choice, locale, choices.body.defaultLocale);
    };
    const asked = mine.body.requested;
    activities = {
      main: asked === null ? null : nameOf(asked.mainActivityId),
      extras: asked === null ? [] : asked.extraActivityIds.map(nameOf),
    };
  }
  const sendable = isSubmittable(page.file);
  const documents = sendable ? await loadSubmitDocuments() : null;
  return (
    // With nothing to send there are no steps to go through, only what was sent to read.
    <SetupFrame
      session={page.session}
      steps={sendable ? { file: page.file, current: 'review' } : undefined}
    >
      <ReviewSubmit
        file={page.file}
        descriptors={page.descriptors}
        csrfToken={page.session.csrfToken}
        activities={activities}
        documents={documents}
      />
    </SetupFrame>
  );
}
