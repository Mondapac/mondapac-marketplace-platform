import 'server-only';
import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { ButtonLink } from '../setup/button-link.tsx';
import { SetupLayout } from '../setup/setup-layout.tsx';
import { STEP_PAD, StepBar } from '../setup/step-layout.tsx';
import { SETUP_ROOT } from '../setup/steps.ts';

/** A setup page that could not be read: its frame, what went wrong and, except on the account page, a way back. */
export async function SetupUnavailable({ back = true }: { readonly back?: boolean }) {
  const t = await getTranslations();
  return (
    <SetupLayout back={back}>
      <div className={`flex flex-1 flex-col gap-4 py-7 ${STEP_PAD}`}>
        <PageHeader title={t('sellers.step.setup')} />
        <LoadError message={t('sellers.page.unavailable')} retryLabel={t('load.retry')} />
      </div>
      {back ? (
        <StepBar>
          <ButtonLink href={SETUP_ROOT} variant="secondary">
            {t('sellers.action.back')}
          </ButtonLink>
        </StepBar>
      ) : null}
    </SetupLayout>
  );
}
