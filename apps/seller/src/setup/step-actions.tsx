'use client';

import { Button } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { ButtonLink } from './button-link.tsx';
import { StepBar } from './step-layout.tsx';
import { previousHref, SETUP_ROOT, type SetupStepKey } from './steps.ts';

/** The buttons of a step: back to the step before, and the one that saves and goes on. */
export function StepActions({
  step,
  pending,
  waiting = false,
  fixing = false,
}: {
  readonly step: SetupStepKey;
  readonly pending: boolean;
  /** Something of the page has to arrive before it can be saved; the page says what. */
  readonly waiting?: boolean;
  /** The seller corrects what was asked: both buttons lead back to that list. */
  readonly fixing?: boolean;
}) {
  const t = useTranslations('sellers.action');
  return (
    <StepBar>
      <ButtonLink href={fixing ? SETUP_ROOT : previousHref(step)} variant="secondary">
        {t('back')}
      </ButtonLink>
      <Button type="submit" loading={pending} softDisabled={waiting} className="max-md:flex-1">
        {t(pending ? 'saving' : fixing ? 'save' : 'save-continue')}
      </Button>
    </StepBar>
  );
}
