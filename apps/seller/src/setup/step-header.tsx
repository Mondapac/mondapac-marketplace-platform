import { useTranslations } from 'next-intl';
import { SetupHeading } from './heading-focus.tsx';
import { STEP_PAD } from './step-layout.tsx';
import type { SetupStepKey } from './steps.ts';

/** The title of a step and one line on what it is for. */
export function StepHeader({
  step,
  sent = false,
}: {
  readonly step: SetupStepKey;
  /** The application waits: the last step shows what was sent, and there is nothing to send. */
  readonly sent?: boolean;
}) {
  const t = useTranslations('sellers');
  return (
    <header className={`flex flex-col gap-1 pt-4 pb-4 md:pt-6 md:pb-5 ${STEP_PAD}`}>
      <SetupHeading title={t(sent ? 'waiting.sent.title' : `steps.${step}`)} />
      <p className="text-fg-muted">{t(sent ? 'waiting.sent.about' : `steps.about.${step}`)}</p>
    </header>
  );
}
