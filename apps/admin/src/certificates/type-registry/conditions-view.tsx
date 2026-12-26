import { Badge } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useActivityName } from './activity-name.ts';
import { conditionsOf, fixedRows, titleOf } from './conditions.ts';
import { SellerPreviewButton, type PreviewOf } from './seller-preview.tsx';
import type { ActivityOption, TypeContent } from './types.ts';
import { languageName, listText, partsText } from '../../shared/intl.ts';
import { isolate } from '@mondapac/ui/format';

function Line({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[14rem_1fr]">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

/**
 * The conditions of a type in a few lines, for the last look before a new type is sent: who can
 * apply, what sellers are asked, how long a certificate runs and the extra review checks.
 */
export function ConditionsLines({
  content,
  activities,
}: {
  readonly content: TypeContent;
  readonly activities: readonly ActivityOption[] | null;
}) {
  const t = useTranslations('certificates.types.conditions');
  const locale = useLocale();
  const activityName = useActivityName(activities);
  const ids = content.eligibleActivityIds ?? [];
  const requirements = content.requirements ?? [];
  const checks = content.reviewChecks ?? [];
  const months = content.maxValidityMonths ?? null;
  const days = content.minDaysLeft ?? null;
  const reminders = content.reminderDays ?? [];
  return (
    <dl className="m-0 flex flex-col gap-2 text-sm">
      <Line label={t('who')}>
        {ids.length === 0 ? t('everyone') : listText(ids.map(activityName), locale)}
      </Line>
      <Line label={t('requirements')}>
        {requirements.length === 0
          ? t('none')
          : listText(
              requirements.map(
                (requirement) =>
                  `${isolate(titleOf(requirement, locale), locale)} (${t(requirement.required ? 'required' : 'optional-answer')})`,
              ),
              locale,
            )}
      </Line>
      {content.requiresExpiry === true ? (
        <>
          <Line label={t('max-validity')}>{months ?? t('change.no-limit')}</Line>
          <Line label={t('min-days')}>{days ?? t('change.no-limit')}</Line>
          <Line label={t('reminders')}>
            {reminders.length === 0
              ? t('change.market-days')
              : listText(reminders.map(String), locale)}
          </Line>
        </>
      ) : null}
      <Line label={t('checks')}>
        {checks.length === 0
          ? t('none')
          : partsText(
              checks.map((check) => check.text),
              locale,
              '; ',
            )}
      </Line>
    </dl>
  );
}

function Card({
  id,
  title,
  aside,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={id} className="m-0 text-base font-semibold">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/**
 * The conditions of the revision on the page of a type: every requirement in every language, since
 * a second admin reads them here before approving.
 */
export function ConditionsView({
  content,
  activities,
  previewOf,
}: {
  /** What the shown revision is, so the preview says what a seller sees of it. */
  readonly previewOf: PreviewOf;
  readonly content: TypeContent;
  readonly activities: readonly ActivityOption[] | null;
}) {
  const t = useTranslations('certificates.types.conditions');
  const pageLocale = useLocale();
  const activityName = useActivityName(activities);
  const locales = Object.keys(content.locales ?? {});
  const mode = content.verificationMode ?? '';
  const issuer = content.requiresIssuerRegistry === true;
  const expiry = content.requiresExpiry === true;
  const ids = content.eligibleActivityIds ?? [];
  const requirements = content.requirements ?? [];
  const checks = content.reviewChecks ?? [];
  const reminders = content.reminderDays ?? [];
  const draft = conditionsOf(content, locales);
  const always = fixedRows({
    mode,
    issuer,
    document: content.requiresDocument === true || mode === 'THIRD_PARTY_DOCUMENT',
    expiry,
    maxValidity: draft.maxValidity !== '',
  });
  const kindName = (kind: string) =>
    t.has(`kind.${kind}` as never) ? t(`kind.${kind}` as never) : kind;
  const several = locales.length > 1;
  /** Texts of one language in its own direction, under the language's code when there are several. */
  const inLanguage = (locale: string, children: ReactNode) => (
    <div key={locale} className="flex flex-col">
      {several ? (
        <span className="text-sm text-fg-muted">{languageName(locale, pageLocale)}</span>
      ) : null}
      <div lang={locale} dir="auto" className="whitespace-pre-line wrap-anywhere">
        {children}
      </div>
    </div>
  );
  const guides = Object.entries(draft.guides).filter(([, guide]) => guide !== '');
  return (
    <>
      <Card
        id="type-provide"
        title={t('provide')}
        aside={
          locales.length === 0 ? null : (
            <SellerPreviewButton
              of={previewOf}
              type={{
                mode,
                issuer,
                names: Object.fromEntries(
                  locales.map((locale) => [locale, content.locales?.[locale]?.name ?? '']),
                ),
                guides: draft.guides,
                always,
                requirements: draft.requirements,
                activities: ids.map(activityName),
                maxValidity: draft.maxValidity,
                minDays: draft.minDays,
              }}
              locales={locales}
              language={
                locales.find((l) => l === pageLocale) ??
                locales.find((l) => l === pageLocale.split('-')[0]) ??
                locales[0]!
              }
            />
          )
        }
      >
        <dl className="m-0 flex flex-col gap-3">
          <Line label={t('who')}>
            {ids.length === 0 ? t('everyone') : listText(ids.map(activityName), pageLocale)}
          </Line>
          <Line label={t('guide')}>
            {guides.length === 0
              ? t('none')
              : guides.map(([locale, guide]) => inLanguage(locale, guide))}
          </Line>
          <Line label={t('always-title')}>
            {always.length === 0
              ? t('none')
              : listText(
                  always.map((row) => t(`always.${row}`)),
                  pageLocale,
                )}
          </Line>
        </dl>
        <h4 className="m-0 text-sm font-medium">{t('requirements')}</h4>
        {requirements.length === 0 ? (
          <p className="m-0 text-sm text-fg-muted">{t('no-requirements')}</p>
        ) : (
          <ol className="m-0 flex list-none flex-col gap-2 p-0">
            {requirements.map((requirement) => (
              <li
                key={requirement.key}
                className="flex flex-col gap-1 rounded-md border border-line p-3 text-sm"
              >
                <p className="m-0 flex flex-wrap items-center gap-2 text-fg-muted">
                  {kindName(requirement.kind)}
                  <Badge tone={requirement.required ? 'info' : 'neutral'}>
                    {t(requirement.required ? 'required' : 'optional-answer')}
                  </Badge>
                </p>
                {Object.entries(requirement.locales).map(([locale, text]) =>
                  inLanguage(
                    locale,
                    <>
                      <span className="block font-medium">{text.title}</span>
                      {(text.help ?? '') === '' ? null : (
                        <span className="block text-fg-muted">{text.help}</span>
                      )}
                      {(requirement.choices ?? []).length === 0 ? null : (
                        <span className="block text-fg-muted">
                          {partsText(
                            requirement.choices!.map((choice) => choice.labels[locale] ?? ''),
                            pageLocale,
                            ' / ',
                          )}
                        </span>
                      )}
                    </>,
                  ),
                )}
              </li>
            ))}
          </ol>
        )}
      </Card>
      {expiry ? (
        <Card id="type-validity" title={t('validity')}>
          <dl className="m-0 flex flex-col gap-3">
            <Line label={t('max-validity')}>
              {content.maxValidityMonths ?? t('change.no-limit')}
            </Line>
            <Line label={t('min-days')}>{content.minDaysLeft ?? t('change.no-limit')}</Line>
            <Line label={t('reminders')}>
              {reminders.length === 0
                ? t('change.market-days')
                : listText(reminders.map(String), pageLocale)}
            </Line>
          </dl>
        </Card>
      ) : null}
      <Card id="type-checks" title={t('checks')}>
        <p className="m-0 text-sm text-fg-muted">{t('checks-help')}</p>
        {checks.length === 0 ? null : (
          <ol className="m-0 flex list-decimal flex-col gap-1 ps-5">
            {checks.map((check) => (
              <li key={check.key} className="wrap-anywhere">
                <bdi>{check.text}</bdi>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </>
  );
}
