import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { SetupHeading } from './heading-focus.tsx';
import { SETUP_ROOT, SETUP_STEPS, stepNumber, type SetupStepKey } from './steps.ts';

/** The link to the account page, the step counter, the title and one line on what the step is for. */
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
    <header className="mb-6 flex max-w-(--mp-size-form-max) flex-col gap-2">
      <Link
        href={SETUP_ROOT}
        className="inline-flex min-h-(--mp-size-control-sm) items-center self-start text-sm font-medium text-link hover:underline"
      >
        {t('step.back')}
      </Link>
      {sent ? null : (
        <p className="text-sm text-fg-muted">
          {t('step.counter', { current: stepNumber(step), total: SETUP_STEPS.length })}
        </p>
      )}
      <SetupHeading title={t(sent ? 'waiting.sent.title' : `steps.${step}`)} />
      <p className="text-fg-muted">{t(sent ? 'waiting.sent.about' : `steps.about.${step}`)}</p>
    </header>
  );
}
