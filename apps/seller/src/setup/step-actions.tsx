'use client';

import { Button, FormActionBar } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { ButtonLink } from './button-link.tsx';
import { previousHref, type SetupStepKey } from './steps.ts';

/** The buttons of a step: back to the step before, and the one that saves and goes on. */
export function StepActions({
  step,
  pending,
  waiting = false,
}: {
  readonly step: SetupStepKey;
  readonly pending: boolean;
  /** Something of the page has to arrive before it can be saved; the page says what. */
  readonly waiting?: boolean;
}) {
  const t = useTranslations('sellers.action');
  return (
    <FormActionBar>
      <ButtonLink href={previousHref(step)} variant="secondary">
        {t('back')}
      </ButtonLink>
      <Button type="submit" loading={pending} softDisabled={waiting}>
        {t(pending ? 'saving' : 'save-continue')}
      </Button>
    </FormActionBar>
  );
}
