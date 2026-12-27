import { Badge, Banner, Button, Card } from '@mondapac/ui';
import { formatDate } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { askedOf, fixHref, isAskedPart } from './asked-changes.ts';
import { useAskedLabel } from './asked-list.tsx';
import { StepHeader } from './step-header.tsx';
import { StepBar, StepBody } from './step-layout.tsx';
import { isSubmittable } from './step-states.ts';
import { ButtonLink } from './button-link.tsx';
import { previousHref, SETUP_ROOT, stepHref, type DetailStepKey } from './steps.ts';
import { placeOfZone } from './store-time.ts';
import { SubmitForm } from './submit-form.tsx';
import type { FormDescriptors, MissingPart, MyFile, SubmitDocuments } from './types.ts';

export interface ReviewActivities {
  readonly main: string | null;
  readonly extras: readonly string[];
}

interface Row {
  readonly key: string;
  readonly label: string;
  readonly value: string | null;
  readonly step: DetailStepKey;
  readonly missing: boolean;
  readonly blocked: boolean;
}

/** Step 4: every saved value with a Change link, what is missing or blocked, and beside them the one send action. */
export function ReviewSubmit({
  file,
  descriptors,
  csrfToken,
  activities = null,
  documents = null,
}: {
  readonly file: MyFile;
  readonly descriptors: FormDescriptors;
  readonly csrfToken: string;
  /** The chosen activities by name; null when they could not be loaded (BUG-038). */
  readonly activities?: ReviewActivities | null;
  /** What the seller agrees to when submitting; null when it cannot be shown now. */
  readonly documents?: SubmitDocuments | null;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const gone = (part: MissingPart) => file.missing.includes(part);
  const outside = file.outsideServiceArea === true;
  const identifierLabel = t.has(descriptors.identifier.labelKey)
    ? t(descriptors.identifier.labelKey)
    : t('sellers.number.title');
  const addressText = (address: Readonly<Record<string, string>> | null): string | null => {
    if (address === null) return null;
    const parts = descriptors.address.fields
      .map((field) => address[field.key]?.trim() ?? '')
      .filter((part) => part !== '');
    return parts.length === 0 ? null : parts.join(', ');
  };
  const taxText = (tax: MyFile['taxRegistration']): string | null => {
    if (tax === null) return null;
    if (!tax.registered || tax.effectiveFrom === null) return t('sellers.submit.tax.no');
    // A calendar day, not an instant: the same day in every zone.
    return t('sellers.submit.tax.yes', { date: formatDate(tax.effectiveFrom, locale, 'UTC') });
  };
  const rows: readonly Row[] = [
    {
      key: 'identifier',
      label: identifierLabel,
      value: file.identifier?.display ?? null,
      step: 'business',
      missing: gone('identifier'),
      blocked: file.registerResult === 'not-matched',
    },
    {
      key: 'taxRegistration',
      label: t('sellers.submit.label.tax'),
      value: taxText(file.taxRegistration ?? null),
      step: 'business',
      missing: gone('taxRegistration'),
      blocked: false,
    },
    {
      key: 'businessName',
      label: t('sellers.business.label.business-name'),
      value: file.general.businessName,
      step: 'business',
      missing: gone('businessName'),
      blocked: false,
    },
    {
      key: 'phone',
      label: t('sellers.business.label.phone'),
      value: file.general.phone,
      step: 'business',
      missing: gone('phone'),
      blocked: false,
    },
    // Only a seller who saved an address of its own beside the sign-in one has the row.
    ...(file.general.contactEmail === null
      ? []
      : [
          {
            key: 'contactEmail',
            label: t('sellers.business.label.contact-email'),
            value: file.general.contactEmail,
            step: 'business' as const,
            missing: false,
            blocked: false,
          },
        ]),
    {
      key: 'storeName',
      label: t('sellers.business.label.store-name'),
      value: file.general.storeName,
      step: 'store',
      missing: gone('storeName'),
      blocked: false,
    },
    {
      key: 'slug',
      label: t('sellers.slug.label'),
      value: file.slug,
      step: 'store',
      missing: gone('slug'),
      blocked: false,
    },
    // Without the names (they could not be loaded) the row is there only when the choice is missing.
    ...(activities === null && !gone('activity')
      ? []
      : [
          {
            key: 'activity',
            label: t('sellers.submit.label.activity'),
            value: activities?.main ?? null,
            step: 'store' as const,
            missing: gone('activity'),
            blocked: false,
          },
        ]),
    ...(activities === null
      ? []
      : [
          {
            key: 'extraActivities',
            label: t('sellers.submit.label.extra-activities'),
            value: activities.extras.length === 0 ? null : activities.extras.join(', '),
            step: 'store' as const,
            missing: false,
            blocked: false,
          },
        ]),
    {
      key: 'address',
      label: t('sellers.submit.label.address'),
      value: addressText(file.address),
      step: 'address',
      missing: gone('address'),
      blocked: outside,
    },
    ...(addressText(file.registeredAddress) === null
      ? []
      : [
          {
            key: 'registered',
            label: t('sellers.submit.label.registered'),
            value: addressText(file.registeredAddress),
            step: 'address' as const,
            missing: false,
            blocked: false,
          },
        ]),
    {
      key: 'timezone',
      label: t('sellers.submit.label.zone'),
      value:
        file.timezone === null
          ? null
          : t('sellers.submit.zone', { place: placeOfZone(file.timezone.operatingTimezone) }),
      step: 'address',
      missing: gone('timezone'),
      blocked: false,
    },
  ];
  const problems = rows.filter((row) => row.missing || row.blocked);
  const first = problems[0];
  const waiting = file.status === 'awaiting-review';
  const asked = askedOf(file);
  const labelOf = useAskedLabel(descriptors.identifier.labelKey);
  const unchanged = asked.filter(({ changed }) => changed === false);
  const again = file.status === 'changes-needed' || file.mayApplyAgain === true;
  const sendable = isSubmittable(file);
  const groups = (['business', 'store', 'address'] as const).map((step) => ({
    step,
    rows: rows.filter((row) => row.step === step),
  }));
  const top = (
    <>
      {waiting ? <Banner tone="attention">{t('sellers.submit.locked')}</Banner> : null}
      {file.registerResult === 'not-matched' && sendable ? (
        <Banner tone="attention">
          <p>{t('sellers.number.status.not-matched')}</p>
          <p>{t('sellers.submit.not-matched-next', { identifierLabel })}</p>
        </Banner>
      ) : null}
      {outside ? <Banner tone="attention">{t('sellers.submit.blocked-area')}</Banner> : null}
      {unchanged.length > 0 && sendable ? (
        <Banner tone="attention" title={t('sellers.asked.unchanged.title')}>
          <ul className="list-disc ps-5">
            {unchanged.map(({ part }) => (
              <li key={part}>
                {isAskedPart(part) ? (
                  <Link href={fixHref(part)} className="underline underline-offset-2">
                    {labelOf(part)}
                  </Link>
                ) : (
                  labelOf(part)
                )}
              </li>
            ))}
          </ul>
          <p>{t('sellers.asked.unchanged.body')}</p>
        </Banner>
      ) : null}
    </>
  );
  const send = !sendable ? undefined : first === undefined ? (
    <SubmitForm
      csrfToken={csrfToken}
      documents={documents}
      again={again}
      timeZone={file.timezone?.operatingTimezone ?? 'UTC'}
    />
  ) : (
    <Card title={t('sellers.submit.agree.title')}>
      <Button disabled block>
        {t(again ? 'sellers.submit.action.again' : 'sellers.submit.action.submit')}
      </Button>
      <p className="text-sm">
        <Link
          href={stepHref(first.step)}
          className="inline-flex min-h-6 items-center text-link hover:underline"
        >
          {t('sellers.submit.help.blocked', { count: problems.length })}
        </Link>
      </p>
    </Card>
  );
  return (
    <>
      <StepHeader step="review" sent={waiting} />
      <StepBody top={top} aside={send}>
        {groups.map((group) => (
          <Card key={group.step} title={t(`sellers.steps.${group.step}`)}>
            <dl className="grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
              {group.rows.map((row) => (
                <div key={row.key} className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <dt className="text-sm text-fg-muted">{row.label}</dt>
                    <dd className="break-words text-fg">
                      {row.value !== null && row.value !== '' ? (
                        <bdi>{row.value}</bdi>
                      ) : (
                        <span className="text-fg-muted">{t('sellers.submit.row.not-entered')}</span>
                      )}
                    </dd>
                  </div>
                  <div className="flex shrink-0 flex-col-reverse items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
                    {row.blocked ? (
                      <Badge tone="attention">{t('sellers.submit.row.blocked')}</Badge>
                    ) : row.missing ? (
                      <Badge tone="attention">{t('sellers.submit.row.missing')}</Badge>
                    ) : null}
                    <Link
                      href={stepHref(row.step)}
                      className="inline-flex min-h-(--mp-size-control-sm) items-center text-sm font-medium text-link hover:underline"
                    >
                      {t('sellers.submit.row.edit')}
                      <span className="sr-only"> {row.label}</span>
                    </Link>
                  </div>
                </div>
              ))}
            </dl>
          </Card>
        ))}
      </StepBody>
      <StepBar>
        <div className="me-auto">
          <ButtonLink
            href={sendable && asked.length === 0 ? previousHref('review') : SETUP_ROOT}
            variant="secondary"
          >
            {t('sellers.action.back')}
          </ButtonLink>
        </div>
      </StepBar>
    </>
  );
}
