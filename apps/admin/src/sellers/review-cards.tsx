import { Banner, Card, DataList } from '@mondapac/ui';
import type { getTranslations } from 'next-intl/server';
import { formatInstantInZone } from '../shared/format.ts';
import { known } from './format.ts';
import {
  CHANGE_PARTS,
  CHANGE_REASONS,
  type RequestedChanges,
  type ReviewAcceptance,
  type ReviewAgreement,
} from './review-types.ts';

interface CardProps {
  readonly t: Awaited<ReturnType<typeof getTranslations>>;
  readonly locale: string;
  readonly zone: string;
}

/** The words the seller reads; `other` is an instruction in the form's list and a plain word here. */
function reasonKey(part: string, reason: string): string {
  const base = 'sellers.decision.changes';
  if (part === 'identifier' && reason === 'not-confirmed') return `${base}.reason-identifier`;
  return `${base}.reason.${reason === 'other' ? 'unknown' : known(reason, CHANGE_REASONS)}`;
}

/** What the seller was asked to change: while it is awaited, and beside the next submission. */
export function RequestedChangesCard({
  t,
  locale,
  zone,
  asked,
  waiting,
}: CardProps & {
  readonly asked: RequestedChanges;
  /** Nothing new was sent yet. */
  readonly waiting: boolean;
}) {
  const key = waiting ? 'waiting' : 'before';
  return (
    <Card title={t(`sellers.review.asked.${key}-title`)}>
      <p className="text-sm text-fg-muted">
        {t(`sellers.review.asked.${key}`, {
          when: formatInstantInZone(asked.requestedAt, locale, zone),
        })}
      </p>
      <DataList
        rows={asked.changes.map(({ part, reason, note }) => ({
          label: t(`sellers.decision.changes.part.${known(part, CHANGE_PARTS)}`),
          value: (
            <>
              <span className="block">{t(reasonKey(part, reason))}</span>
              {note === null ? null : (
                <span className="block font-normal">
                  {t('sellers.review.asked.note')} <bdi>{note}</bdi>
                </span>
              )}
            </>
          ),
        }))}
        missing={t('sellers.review.not-given')}
      />
    </Card>
  );
}

/** Which documents the seller agreed to with the application, and when (VER-11). */
export function AgreementCard({
  t,
  locale,
  zone,
  agreement,
  pending,
}: CardProps & {
  readonly agreement: ReviewAgreement;
  /** The submission waits for a decision. */
  readonly pending: boolean;
}) {
  const accepted = (one: ReviewAcceptance | null) =>
    one === null
      ? null
      : t('sellers.review.agreement.accepted', {
          no: one.versionNo,
          when: formatInstantInZone(one.acceptedAt, locale, zone),
        });
  return (
    <Card title={t('sellers.review.agreement.title')}>
      {agreement.state === 'recorded' ? (
        <DataList
          rows={[
            { label: t('sellers.review.agreement.terms'), value: accepted(agreement.sellerTerms) },
            {
              label: t('sellers.review.agreement.licence'),
              value: accepted(agreement.licenceStatement),
            },
            {
              label: t('sellers.review.agreement.details'),
              value:
                agreement.detailsStatementVersionNo === null
                  ? null
                  : t('sellers.review.agreement.version', {
                      no: agreement.detailsStatementVersionNo,
                    }),
            },
          ]}
          missing={t('sellers.review.not-given')}
        />
      ) : agreement.state === 'missing' ? (
        <Banner tone="critical">
          {t('sellers.review.agreement.missing')}
          {pending ? ` ${t('sellers.review.agreement.missing-pending')}` : null}
        </Banner>
      ) : (
        <p className="text-sm text-fg-muted">{t(`sellers.review.agreement.${agreement.state}`)}</p>
      )}
    </Card>
  );
}
