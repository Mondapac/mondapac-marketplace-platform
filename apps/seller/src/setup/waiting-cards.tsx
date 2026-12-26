import { Card, LinkButton } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { StepItem } from '../shared/step-item.tsx';
import type { PrepareStep } from './prepare-steps.ts';
import { REVIEW_HREF } from './steps.ts';
import type { MyFile } from './types.ts';
import { WithdrawSubmission } from './withdraw-submission.tsx';

const TITLE_ID = 'get-ready-while-waiting';
const STATE_TEXT = {
  done: 'account.step-done',
  todo: 'account.step-todo',
  unknown: 'waiting.not-checked',
} as const;

/** What the seller can prepare while we read its application (sign-up PR 3.2). */
export function PrepareCard({ steps }: { readonly steps: readonly PrepareStep[] }) {
  const t = useTranslations('sellers');
  const locale = useLocale();
  const next = steps.findIndex((step) => step.state === 'todo');
  const about = steps.every((step) => step.state === 'done')
    ? 'waiting.prepare.all-done'
    : // Two-step sign-in alone prepares nothing a customer will see.
      steps.some((step) => step.id !== 'two-step')
      ? 'waiting.prepare.body'
      : null;
  return (
    <Card title={t('waiting.prepare.title')}>
      {about === null ? null : <p className="text-sm text-fg-muted">{t(about)}</p>}
      <ol className="flex flex-col divide-y divide-line">
        {steps.map((step, index) => {
          const titleId = `${TITLE_ID}-${step.id}`;
          return (
            <StepItem
              key={step.id}
              id={step.id}
              titleId={titleId}
              state={step.state}
              stateLabel={t(STATE_TEXT[step.state])}
              index={index}
              locale={locale}
              title={t(`waiting.${step.id}.title`)}
              text={
                step.state === 'unknown'
                  ? t('waiting.unknown')
                  : t(`waiting.${step.id}.${step.text}`, {
                      count: step.count ?? 0,
                      max: step.max ?? 0,
                    })
              }
            >
              {step.action === undefined ? null : (
                <LinkButton
                  variant={index === next ? 'primary' : 'secondary'}
                  aria-describedby={titleId}
                  href={step.action.href}
                  className="w-full shrink-0 sm:w-auto"
                >
                  {t(`waiting.action.${step.action.label}`)}
                </LinkButton>
              )}
            </StepItem>
          );
        })}
      </ol>
    </Card>
  );
}

/** What we have, and how to change it. While an application waits its draft is what was sent. */
export function SentCard({
  file,
  csrfToken,
  identifierLabelKey,
  supportEmail,
}: {
  readonly file: MyFile;
  readonly csrfToken: string;
  readonly identifierLabelKey: string | undefined;
  readonly supportEmail: string;
}) {
  const t = useTranslations();
  const identifierLabel =
    identifierLabelKey !== undefined && t.has(identifierLabelKey)
      ? t(identifierLabelKey)
      : t('sellers.number.title');
  const rows = [
    [t('sellers.business.label.store-name'), file.general.storeName],
    [t('sellers.business.label.business-name'), file.general.businessName],
    [identifierLabel, file.identifier?.display ?? null],
  ] as const;
  return (
    <Card title={t('sellers.waiting.sent.title')}>
      <dl className="flex flex-col gap-3">
        {rows.map(([label, value]) =>
          !value ? null : (
            <div key={label}>
              <dt className="text-sm text-fg-muted">{label}</dt>
              <dd className="break-words text-fg">
                <bdi>{value}</bdi>
              </dd>
            </div>
          ),
        )}
      </dl>
      <p className="text-sm text-fg-muted">{t('sellers.waiting.sent.change')}</p>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <LinkButton href={REVIEW_HREF} variant="secondary" className="w-full sm:w-auto">
          {t('sellers.waiting.sent.see')}
        </LinkButton>
        <WithdrawSubmission csrfToken={csrfToken} />
      </div>
      {supportEmail === '' ? null : (
        <a
          className="inline-flex min-h-11 items-center self-start font-medium text-link underline lg:min-h-0"
          href={`mailto:${supportEmail}?subject=${encodeURIComponent(t('sellers.waiting.sent.subject'))}`}
        >
          {t('sellers.preparing.contact')}
        </a>
      )}
    </Card>
  );
}
