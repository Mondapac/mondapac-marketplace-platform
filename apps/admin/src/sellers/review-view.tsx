import { formatDate } from '@mondapac/ui/format';
import { BackLink, Badge, Banner, Card, DataList, PageHeader } from '@mondapac/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { dayInZone, formatInstantInZone } from '../shared/format.ts';
import { ACCESS, ACCESS_TONE } from './access-tone.ts';
import { addressLines, areaName, known } from './format.ts';
import { AgreementCard, RequestedChangesCard } from './review-cards.tsx';
import { DecisionPanel } from './decision-panel.tsx';
import { RegisterRelookup } from './register-relookup.tsx';
import type { ReviewContent, ReviewRead, ReviewRevision } from './review-types.ts';
import { listText } from '../shared/intl.ts';

type Translate = Awaited<ReturnType<typeof getTranslations>>;

const KINDS = ['onboarding', 'identity-change'];
const REVISION_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'superseded',
  'withdrawn',
  'changes-requested',
];
const REGISTER_STATES = ['not-performed', 'active', 'negative', 'unavailable', 'stale'];
const SNAPSHOT_OUTCOMES = ['not-performed', 'active', 'not-found', 'cancelled', 'unavailable'];
const MISMATCHES = ['business-name', 'indirect-tax-registration', 'postcode'];

interface Row {
  readonly label: string;
  readonly value: string | null;
  /** A number, an email address or a part of one hidden by dots, which always read from left to right. */
  readonly leftToRight?: true;
  /** Said beside the value. */
  readonly note?: string;
}

function contentRows(t: Translate, revision: ReviewRevision): Row[] {
  const content: ReviewContent = revision.content;
  return [
    { label: t('sellers.review.field.store-name'), value: content.storeName },
    {
      label: t('sellers.review.field.business-name'),
      // Blank only after the register withdrew the name: no application is sent without one.
      value:
        content.businessName === ''
          ? t('sellers.review.business-name.deleted')
          : content.businessName,
      ...(revision.businessNameFromRegister === true
        ? { note: t('sellers.review.business-name.from-register') }
        : {}),
    },
    {
      label: t('sellers.review.field.identifier'),
      value:
        content.identifier === null
          ? null
          : // Schemes are acronyms (ABN, NZBN, VAT): shown in capitals.
            `${content.identifier.scheme.toUpperCase()} ${content.identifier.display}`,
    },
    { label: t('sellers.review.field.phone'), value: content.phone, leftToRight: true },
    { label: t('sellers.review.field.contact-email'), value: content.contactEmail },
    { label: t('sellers.review.field.address'), value: addressLines(content.address) },
    {
      label: t('sellers.review.field.registered-address'),
      value: addressLines(content.registeredAddress),
    },
    {
      label: t('sellers.review.field.indirect-tax'),
      value:
        content.registeredForIndirectTax === null
          ? null
          : t(`sellers.review.yes-no.${content.registeredForIndirectTax ? 'yes' : 'no'}`),
    },
  ];
}

function Revision({
  locale,
  zone,
  t,
  heading,
  revision,
  against,
}: {
  readonly t: Translate;
  readonly locale: string;
  readonly zone: string;
  readonly heading: string;
  readonly revision: ReviewRevision;
  /** The approved revision to mark changed fields against, when shown beside a change. */
  readonly against: ReviewRevision | null;
}) {
  const rows = contentRows(t, revision);
  const before = against === null ? null : contentRows(t, against);
  return (
    <Card title={heading}>
      <p className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
        {t('sellers.review.revision-line', {
          kind: t(`sellers.review.kind.${known(revision.kind, KINDS)}`),
          no: revision.revisionNo,
          when: formatInstantInZone(revision.createdAt, locale, zone),
        })}
        <Badge tone="neutral">
          {t(`sellers.review.revision-status.${known(revision.status, REVISION_STATUSES)}`)}
        </Badge>
      </p>
      {(revision.reviewDueAt ?? null) === null ? null : (
        <p className="flex flex-wrap items-center gap-2 text-sm text-fg">
          {t('sellers.review.due', {
            // The day the seller was told, so in the zone of the store and not in the admin's.
            day: dayInZone(revision.reviewDueAt ?? null, locale, revision.operatingTimezone),
            zone: revision.operatingTimezone,
          })}
          {revision.answerLate === true ? (
            <Badge tone="critical">{t('sellers.review.late')}</Badge>
          ) : null}
        </p>
      )}
      {revision.serviceAreaClosed === true && revision.status === 'pending' ? (
        <Banner tone="attention">
          {t('sellers.review.closed-area', {
            area: areaName(revision.serviceAreaCode, revision.serviceAreaName) ?? '',
          })}
        </Banner>
      ) : null}
      {revision.storeNameClaimWords.length > 0 ? (
        <Banner tone="attention" title={t('sellers.review.claim-words.title')}>
          <p>
            {t('sellers.review.claim-words.body', {
              words: listText(revision.storeNameClaimWords, locale),
            })}
          </p>
        </Banner>
      ) : null}
      <DataList
        rows={[
          ...rows.map((row, index) => {
            const changed = before !== null && before[index]?.value !== row.value;
            return {
              label: row.label,
              value:
                row.value === null && !changed ? null : (
                  <>
                    {row.value === null ? (
                      <span className="font-normal text-fg-muted">
                        {t('sellers.review.not-given')}
                      </span>
                    ) : (
                      <bdi dir={row.leftToRight ? 'ltr' : undefined}>{row.value}</bdi>
                    )}
                    {row.note === undefined ? null : (
                      <span className="ms-2">
                        <Badge tone="neutral">{row.note}</Badge>
                      </span>
                    )}
                    {changed ? (
                      <span className="ms-2">
                        <Badge tone="info">{t('sellers.review.changed')}</Badge>
                      </span>
                    ) : null}
                  </>
                ),
            };
          }),
          {
            label: t('sellers.review.field.service-area'),
            value:
              revision.serviceAreaOutside === true ? (
                <>
                  <bdi>{areaName(revision.serviceAreaCode, revision.serviceAreaName)}</bdi>
                  <span className="ms-2">
                    <Badge tone="critical">{t('sellers.review.outside-area')}</Badge>
                  </span>
                </>
              ) : (
                areaName(revision.serviceAreaCode, revision.serviceAreaName)
              ),
          },
          { label: t('sellers.review.field.timezone'), value: revision.operatingTimezone },
        ]}
        missing={t('sellers.review.not-given')}
      />
    </Card>
  );
}

/** What unblocks the approval: a register answer, a new manual check, or either. */
function blocksKey({ state, manualCheck }: ReviewRead['register']): string {
  if (state === 'negative') return 'blocks-negative';
  return manualCheck === null ? 'blocks' : 'blocks-manual';
}

function RegisterPanel({
  t,
  locale,
  zone,
  review,
  relookup,
  canSettleTax,
}: {
  readonly t: Translate;
  readonly locale: string;
  readonly zone: string;
  readonly review: ReviewRead;
  /** The anti-forgery token when this reviewer may ask the register again, else null. */
  readonly relookup: string | null;
  readonly canSettleTax: boolean;
}) {
  const { register, current } = review;
  const snapshot = current.registerAtSubmission;
  const tax = current.taxRegistration ?? null;
  const taxText =
    tax === null
      ? null
      : tax.registered && tax.effectiveFrom !== null
        ? // A calendar day, not an instant: the same day in every zone.
          t('sellers.review.register.seller-tax.yes', {
            date: formatDate(tax.effectiveFrom, locale, 'UTC'),
          })
        : t('sellers.review.register.seller-tax.no');
  // Whether it also holds the approval is the API's word, `taxHold` (ADR-0073 decision 3.3): an
  // answer confirmed with evidence still differs, and holds nothing. The register's answer of today replaces the one kept at the submission.
  const taxDiffers = (
    register.state === 'active' ? register.mismatches : snapshot.mismatches
  ).includes('indirect-tax-registration');
  return (
    <Card title={t('sellers.review.register.title')}>
      {register.lookup === 'none' ? (
        <p className="text-fg-muted">{t('sellers.review.register.none')}</p>
      ) : null}
      <DataList
        rows={[
          {
            label: t('sellers.review.register.state'),
            value: t(
              `sellers.review.register.state-value.${known(register.state, REGISTER_STATES)}`,
            ),
          },
          {
            label: t('sellers.review.register.checked'),
            value:
              register.checkedAt === null
                ? null
                : formatInstantInZone(register.checkedAt, locale, zone),
          },
          ...(register.mismatches.length > 0
            ? [
                {
                  label: t('sellers.review.register.mismatches'),
                  value: listText(
                    register.mismatches.map((flag) =>
                      t(`sellers.review.register.mismatch.${known(flag, MISMATCHES)}`),
                    ),
                    locale,
                  ),
                },
              ]
            : []),
          {
            label: t('sellers.review.register.seller-tax.label'),
            value:
              taxText !== null && taxDiffers ? (
                <>
                  {taxText}
                  <span className="ms-2">
                    <Badge tone="attention">
                      {t('sellers.review.register.seller-tax.differs')}
                    </Badge>
                  </span>
                </>
              ) : (
                taxText
              ),
          },
          {
            label: t('sellers.review.register.at-submission'),
            value: t(
              `sellers.review.register.outcome.${known(snapshot.outcome, SNAPSHOT_OUTCOMES)}`,
            ),
          },
          {
            label: t('sellers.review.register.approval'),
            value: register.blocksApproval ? (
              t(`sellers.review.register.${blocksKey(register)}`)
            ) : register.taxHold === true ? (
              <>
                {t('sellers.review.register.tax-hold')}{' '}
                {canSettleTax ? (
                  <a href="#gst" className="font-medium text-link underline">
                    {t('sellers.review.register.tax-hold-link')}
                  </a>
                ) : null}
              </>
            ) : (
              t('sellers.review.register.clear')
            ),
          },
        ]}
        missing={t('sellers.review.not-given')}
      />
      {relookup === null || register.lookup === 'none' ? null : (
        <RegisterRelookup
          sellerId={review.sellerId}
          csrfToken={relookup}
          disabled={review.decisionInProgress}
        />
      )}
    </Card>
  );
}

/** The first card's heading by the revision's state: "Under review" only while it is pending. */
function revisionHeading(review: ReviewRead): string {
  if (review.current.status !== 'pending') return 'sellers.review.current';
  return review.previous === null ? 'sellers.review.under-review' : 'sellers.review.proposed';
}

/** One seller application for a reviewer, read only: access state, the revision, the register. */
export async function ReviewView({
  review,
  decide,
  header,
  reveal,
  zone = 'UTC',
  canSettleTax = false,
}: {
  readonly review: ReviewRead;
  /** This reviewer may confirm a GST answer: the page has the GST card (`#gst`) below. */
  readonly canSettleTax?: boolean;
  /** The zone the times read in: the admin's own, else the Market's. */
  readonly zone?: string;
  /** The page's own title row (the seller page header); without it the view draws a plain one. */
  readonly header?: ReactNode;
  /* `null` draws no title row at all: the page shows its header above its tabs. */
  /** What the session may do about a pending application; absent for a read-only page. */
  readonly decide?: {
    readonly canDecide: boolean;
    readonly canCheck: boolean;
    readonly csrfToken: string;
  };
  /**
   * Where "Show details" and "Hide details" lead: plain links to this page, so a reveal is one
   * explicit request, audited by the API, and gone on the next visit.
   */
  readonly reveal?: { readonly showHref: string; readonly hideHref: string };
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  const access = known(review.access, ACCESS);
  return (
    <div className="flex flex-col gap-6">
      {header !== undefined ? (
        header
      ) : (
        <div className="flex flex-col items-start gap-2">
          <BackToSellers label={t('sellers.review.back')} />
          <div className="flex flex-wrap items-center gap-3">
            <PageHeader title={<bdi>{review.current.content.storeName}</bdi>} />
            <Badge tone={ACCESS_TONE[access] ?? 'neutral'}>
              {t(`sellers.review.access.${access}`)}
            </Badge>
          </div>
        </div>
      )}
      {reveal === undefined || review.access === 'pending' ? null : (
        <Banner
          tone={review.masked ? 'info' : 'attention'}
          title={t(review.masked ? 'sellers.review.mask.title' : 'sellers.review.mask.shown-title')}
        >
          <p>
            {t(
              review.masked
                ? review.current.status === 'pending'
                  ? 'sellers.review.mask.show-to-review'
                  : 'sellers.review.mask.body'
                : 'sellers.review.mask.shown-body',
            )}
          </p>
          <p>
            <a
              href={review.masked ? reveal.showHref : reveal.hideHref}
              className="inline-flex min-h-11 items-center font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
            >
              {t(review.masked ? 'sellers.review.mask.show' : 'sellers.review.mask.hide')}
            </a>
          </p>
        </Banner>
      )}
      {(review.changesRequested ?? null) === null ? null : (
        <RequestedChangesCard
          t={t}
          locale={locale}
          asked={review.changesRequested!}
          waiting={review.current.status !== 'pending'}
          zone={zone}
        />
      )}
      <Revision
        t={t}
        locale={locale}
        zone={zone}
        heading={t(revisionHeading(review))}
        revision={review.current}
        against={review.previous}
      />
      {review.previous === null ? null : (
        <Revision
          t={t}
          locale={locale}
          zone={zone}
          heading={t('sellers.review.approved-revision')}
          revision={review.previous}
          against={null}
        />
      )}
      <RegisterPanel
        t={t}
        locale={locale}
        zone={zone}
        review={review}
        canSettleTax={canSettleTax}
        relookup={
          // The number of a waiting submission is the number the file holds: a change withdraws it.
          decide?.canCheck === true &&
          review.access === 'pending' &&
          review.current.status === 'pending'
            ? decide.csrfToken
            : null
        }
      />
      {review.agreement === undefined ? null : (
        <AgreementCard
          t={t}
          locale={locale}
          zone={zone}
          agreement={review.agreement}
          pending={review.current.status === 'pending'}
        />
      )}
      {/* Only a waiting submission can be decided: one sent back for changes waits for the seller. */}
      {decide?.canDecide === true &&
      review.access === 'pending' &&
      review.current.status === 'changes-requested' ? (
        <Card title={t('sellers.decision.title')}>
          <p className="text-sm text-fg-muted">{t('sellers.review.asked.no-decision')}</p>
        </Card>
      ) : null}
      {decide !== undefined &&
      review.access === 'pending' &&
      review.current.status === 'pending' &&
      (decide.canDecide || decide.canCheck) ? (
        <DecisionPanel
          key={review.current.id}
          sellerId={review.sellerId}
          revisionId={review.current.id}
          register={review.register}
          decisionInProgress={review.decisionInProgress}
          canDecide={decide.canDecide}
          canCheck={decide.canCheck}
          canSettleTax={canSettleTax}
          csrfToken={decide.csrfToken}
        />
      ) : null}
    </div>
  );
}

/** The way back to the list, above the page heading. */
export function BackToSellers({ label }: { readonly label: string }) {
  return <BackLink href="/sellers" label={label} />;
}
