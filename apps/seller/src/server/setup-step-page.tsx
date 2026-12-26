import { LoadError } from '@mondapac/ui';
import 'server-only';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { SetupStepKey } from '../setup/steps.ts';
import { StepHeader } from '../setup/step-header.tsx';
import { PreparingPage } from './preparing-page.tsx';
import { SetupFrame } from './setup-frame.tsx';
import { loadSetupPage, type SetupPage } from './setup-page.ts';

type Loaded = Extract<SetupPage, { kind: 'ok' }>;

/** Shared frame of steps 1 to 3: loads the data, shows the full page, the step's title and the form. */
export async function SetupStepPage({
  step,
  children,
}: {
  readonly step: SetupStepKey;
  readonly children: (page: Loaded) => ReactNode;
}) {
  const page = await loadSetupPage();
  if (page.kind === 'preparing') return <PreparingPage session={page.session} />;
  if (page.kind !== 'ok') {
    const t = await getTranslations();
    return <LoadError message={t('sellers.page.unavailable')} retryLabel={t('load.retry')} />;
  }
  return (
    <SetupFrame session={page.session} steps={{ file: page.file, current: step }}>
      <StepHeader step={step} />
      {children(page)}
    </SetupFrame>
  );
}
