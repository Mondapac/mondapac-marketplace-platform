import { formatCount, Icon } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { StepMark } from './step-mark.tsx';
import type { StepView } from './step-states.ts';
import { SETUP_ROOT, SETUP_STEPS, stepNumber, type SetupStepKey } from './steps.ts';

const TONE = {
  done: 'text-success-fg',
  todo: 'text-fg-muted',
  needs: 'text-attention-fg',
  waiting: 'text-fg-muted',
} as const;

/**
 * The four steps beside the one that is open: a column from 1200 px, a row above the form from
 * 760 px. Below that `StepProgress` takes its place.
 */
export function StepList({
  steps,
  current,
  sent = false,
  closed = false,
}: {
  readonly steps: readonly StepView[];
  readonly current: SetupStepKey;
  /** The application waits for its answer. */
  readonly sent?: boolean;
  /** The application cannot be sent whatever is filled in, so nothing opens the last step. */
  readonly closed?: boolean;
}) {
  const t = useTranslations('sellers');
  const locale = useLocale();
  const stateText = (step: StepView): string => {
    if (step.state === 'done') return t('account.step-done');
    if (step.state === 'needs') return t('account.step-needs');
    if (step.key === 'review') {
      if (sent) return t('account.badge.awaiting-review');
      if (step.state === 'todo') return t('account.badge.ready');
      return t(closed || step.key === current ? 'account.status-waiting' : 'step.opens-later');
    }
    return step.key === current
      ? t('step.in-progress')
      : t('account.detail-fields-left', { count: step.left });
  };
  return (
    <nav
      aria-label={t('account.steps')}
      className="hidden border-line bg-surface px-4 py-2.5 max-[74.99rem]:border-b md:block min-[75rem]:border-e min-[75rem]:pt-7 min-[75rem]:pb-5"
    >
      <div className="min-[75rem]:sticky min-[75rem]:top-[calc(var(--mp-size-topbar)+1.75rem)] min-[75rem]:flex min-[75rem]:min-h-[calc(100vh-var(--mp-size-topbar)-3rem)] min-[75rem]:flex-col">
        <ol className="flex gap-1 min-[75rem]:flex-col">
          {steps.map((step) => {
            const here = step.key === current;
            const body = (
              <>
                <StepMark
                  label={formatCount(stepNumber(step.key), false, locale)}
                  done={step.state === 'done'}
                  current={here}
                />
                <span className="min-w-0 flex-1">
                  <span
                    className={`block break-words text-sm min-[75rem]:text-base ${here ? 'font-semibold text-link' : 'font-medium text-fg'}`}
                  >
                    {t(`steps.${step.key}`)}
                  </span>
                  <span className="sr-only">, </span>
                  <span className={`block text-sm max-[74.99rem]:sr-only ${TONE[step.state]}`}>
                    {stateText(step)}
                  </span>
                </span>
                {step.state === 'needs' ? (
                  <Icon name="alert-circle" className="text-attention-fg min-[75rem]:hidden" />
                ) : null}
              </>
            );
            const row = `flex min-h-11 items-center gap-2 rounded-md px-2 py-2 min-[75rem]:items-start min-[75rem]:gap-3 min-[75rem]:px-3 min-[75rem]:py-2.5 ${here ? 'bg-selected' : ''}`;
            return (
              <li key={step.key} className="min-w-0 flex-1">
                {step.href === null ? (
                  <div aria-current={here ? 'step' : undefined} className={row}>
                    {body}
                  </div>
                ) : (
                  <Link
                    href={step.href}
                    aria-current={here ? 'step' : undefined}
                    className={`${row} ${here ? '' : 'hover:bg-muted'}`}
                  >
                    {body}
                  </Link>
                )}
              </li>
            );
          })}
        </ol>
        <p className="mt-auto hidden border-t border-line px-3 pt-3 text-sm text-fg-muted min-[75rem]:block">
          {t('step.saved-note')}
        </p>
      </div>
    </nav>
  );
}

/** The phone's place for the list: which step this is, the way to all of them, and a bar. */
export function StepProgress({ current }: { readonly current: SetupStepKey }) {
  const t = useTranslations('sellers.step');
  const total = SETUP_STEPS.length;
  const at = stepNumber(current);
  return (
    <div className="border-b border-line bg-surface px-4 pb-3 md:hidden">
      <div className="flex items-center justify-between gap-3 text-sm">
        <p className="font-medium text-fg">{t('counter', { current: at, total })}</p>
        <Link
          href={SETUP_ROOT}
          className="inline-flex min-h-11 items-center font-medium text-link hover:underline"
        >
          {t('all')}
        </Link>
      </div>
      <div aria-hidden="true" className="grid grid-cols-4 gap-1.5">
        {SETUP_STEPS.map(({ key }) => (
          <span
            key={key}
            className={`h-1 rounded-full ${stepNumber(key) <= at ? 'bg-accent' : 'bg-line-control'}`}
          />
        ))}
      </div>
    </div>
  );
}
