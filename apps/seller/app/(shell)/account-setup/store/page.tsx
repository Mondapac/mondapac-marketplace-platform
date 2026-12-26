import { LoadError } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { SetupStepPage } from '../../../../src/server/setup-step-page.tsx';
import { fixOf } from '../../../../src/setup/asked-changes.ts';
import { stepHref } from '../../../../src/setup/steps.ts';
import { StoreForm } from '../../../../src/setup/store-form.tsx';
import type { ActivityChoices, MyActivities } from '../../../../src/setup/types.ts';

export async function generateMetadata() {
  const t = await getTranslations('sellers');
  return { title: `${t('steps.store')} – ${t('page.title-suffix')}` };
}

export default async function StorePage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly fix?: string | string[] }>;
}) {
  const [choices, mine, t, { fix }] = await Promise.all([
    serverGet<ActivityChoices>('catalog/own/business-activities'),
    serverGet<MyActivities>('sellers/my-file/activities'),
    getTranslations(),
    searchParams,
  ]);
  if (choices.kind === 'signed-out' || mine.kind === 'signed-out') redirect('/session-ended');
  // No file yet when this was read (right after the email is confirmed): nothing chosen. Whether
  // the page can open at all is `SetupStepPage`'s own read of the file.
  const chosen = mine.kind === 'ok' ? mine.body : null;
  const noFileYet = mine.kind === 'not-found' && mine.code === 'file.not-found';
  return (
    <SetupStepPage step="store">
      {({ file, descriptors, session }) => {
        // The store name is saved with the details of step 1, which the API keeps only with a phone.
        if (file.general.phone === null) redirect(stepHref('business'));
        if (choices.kind !== 'ok' || (chosen === null && !noFileYet)) {
          return (
            <LoadError message={t('sellers.activity.load-error')} retryLabel={t('load.retry')} />
          );
        }
        return (
          <StoreForm
            file={file}
            csrfToken={session.csrfToken}
            storefrontAddress={panelConfig().storefrontAddress}
            claimWords={descriptors.claimWords ?? []}
            choices={choices.body}
            fix={fixOf(fix)}
            initialActivities={{
              main: chosen?.requested?.mainActivityId ?? chosen?.assigned.mainActivityId ?? null,
              extras:
                chosen?.requested?.extraActivityIds ?? chosen?.assigned.extraActivityIds ?? [],
            }}
          />
        );
      }}
    </SetupStepPage>
  );
}
