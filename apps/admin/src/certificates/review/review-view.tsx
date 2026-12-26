import { Badge, Banner, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { When } from '../../shared/when.tsx';
import { wordsFor } from './label.ts';
import { FullHistory, RevokeAction } from './record-forms.tsx';
import { ChecksForm, ConfirmationForm, DecisionForm, ScopeForm } from './review-forms.tsx';
import { ReviewProgress } from './review-progress.tsx';
import { SellerAnswers } from './seller-answers.tsx';
import { numberFiles, SubmissionFiles } from './submission-files.tsx';
import { type ReviewPage } from './types.ts';

const ISSUER_TONE: Readonly<Record<string, BadgeTone>> = {
  active: 'success',
  proposed: 'neutral',
  'closed-to-new': 'attention',
  derecognised: 'critical',
};

function Row({ label, children }: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[12rem_1fr]">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

function Section({
  id,
  title,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="rounded-lg border border-line bg-surface p-4">
      <h3 id={id} className="mb-3 text-lg font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

/**
 * The review page of one submission (certificates design CA2). Read-only sections, then the
 * checks, the location and scope, and the decision. Plain text only: every value is shown as text.
 * `canReview` records checks and scope; `canDecide` (the protected approve permission) decides.
 */
export function ReviewView({
  page,
  typeName,
  canReview,
  canDecide,
  canRevoke = false,
  canHistory = false,
  revoked = false,
  csrfToken,
}: {
  readonly page: ReviewPage;
  readonly typeName: string;
  readonly canReview: boolean;
  readonly canDecide: boolean;
  /** The protected revoke permission: Revoke is offered for an approved or expired record. */
  readonly canRevoke?: boolean;
  /** The protected document view permission: the full, audited history is offered. */
  readonly canHistory?: boolean;
  /** The page was opened right after a revoke. */
  readonly revoked?: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('certificates.review');
  const tr = useTranslations();
  const queue = useTranslations('certificates.queue');
  const { certificate, submission } = page;
  const decided = !submission.pending;
  const issuerBlocks =
    submission.issuer !== null &&
    (submission.issuer.state === 'closed-to-new' || submission.issuer.state === 'derecognised');
  const requirements = submission.requirements ?? [];
  const asked = new Set(requirements.map(({ key }) => key));
  const files = numberFiles(page.documents, requirements);
  // A file that answers a requirement is shown with that answer; every other one here.
  const certificateFiles = files.filter(({ file }) => !asked.has(file.requirementKey ?? ''));
  const store = page.business.storeName ?? t('decision.seller-fallback');
  const common = {
    certificateId: certificate.certificateId,
    submissionId: submission.submissionId,
    csrfToken,
  };
  return (
    <ReviewProgress>
      <div className="flex flex-col gap-4">
        <p>
          <a className="font-medium text-link underline" href="/certificates">
            {t('back')}
          </a>
        </p>
        <header className="flex flex-col gap-2">
          <h2 className="text-xl font-semibold wrap-anywhere">
            <bdi>{page.business.storeName ?? t('seller-fallback')}</bdi>{' '}
            <a
              className="text-base font-normal text-link underline"
              href={`/sellers/${encodeURIComponent(certificate.sellerId)}`}
            >
              {t('open-seller')}
            </a>
          </h2>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              <bdi>{typeName}</bdi>
            </span>
            <Badge tone="neutral">{queue(`kind.${submission.kind as 'initial'}`)}</Badge>
            <span>{queue('submission-no', { n: submission.submissionNo })}</span>
            <Badge tone={certificate.status === 'revoked' ? 'critical' : 'info'}>
              {wordsFor(tr, 'status', certificate.status)}
            </Badge>
          </p>
          {canRevoke && (certificate.status === 'approved' || certificate.status === 'expired') ? (
            <div>
              <RevokeAction
                certificateId={certificate.certificateId}
                version={certificate.version}
                reasons={page.reasons.revoked ?? []}
                store={store}
                csrfToken={csrfToken}
              />
            </div>
          ) : null}
        </header>

        {revoked && certificate.status === 'revoked' ? (
          <div role="status">
            <Banner tone="success">{t('revoke.done')}</Banner>
          </div>
        ) : null}

        {decided ? <Banner tone="attention">{t('not-pending')}</Banner> : null}
        {submission.issuer?.state === 'closed-to-new' ? (
          <Banner tone="attention">{t('issuer-closed')}</Banner>
        ) : null}
        {submission.issuer?.state === 'derecognised' ? (
          <Banner tone="critical">{t('issuer-derecognised')}</Banner>
        ) : null}

        <Section id="rv-values" title={t('values.title')}>
          <dl className="flex flex-col gap-2">
            <Row label={t('values.issuer')}>
              {submission.issuer === null ? (
                <span className="text-fg-muted">{t('none')}</span>
              ) : (
                <>
                  <bdi>{submission.issuer.displayName}</bdi>{' '}
                  <Badge tone={ISSUER_TONE[submission.issuer.state] ?? 'neutral'}>
                    {t(`issuer-state.${submission.issuer.state as 'active'}`)}
                  </Badge>
                </>
              )}
            </Row>
            <Row label={t('values.number')}>
              <bdi>{submission.certificateNumber ?? t('none')}</bdi>
            </Row>
            <Row label={t('values.issued')}>{submission.issueDate ?? t('none')}</Row>
            <Row label={t('values.expires')}>
              {submission.expiryDate === null ? (
                t('none')
              ) : (
                <>
                  {submission.expiryDate}{' '}
                  <span className="text-sm text-fg-muted">
                    {t('values.zone', { zone: submission.submittedZone })}
                  </span>
                </>
              )}
            </Row>
            {submission.selfDeclared === null ? null : (
              <Row label={t('values.self-declared')}>
                {submission.selfDeclared ? t('yes') : t('no')}
                {submission.selfDeclarationNote === null ? null : (
                  <span className="block text-sm">
                    <bdi>{submission.selfDeclarationNote}</bdi>
                  </span>
                )}
              </Row>
            )}
            <Row label={t('values.submitted')}>
              <When iso={submission.submittedAt} missing="-" />
            </Row>
          </dl>
        </Section>

        {requirements.length === 0 ? null : (
          <Section id="rv-answers" title={t('answers.title')}>
            <SellerAnswers
              certificateId={certificate.certificateId}
              requirements={requirements}
              files={files}
            />
            {files.length === certificateFiles.length ? null : (
              <p className="mt-3 text-sm text-fg-muted">{t('documents.note')}</p>
            )}
          </Section>
        )}

        <Section id="rv-docs" title={t('documents.title')}>
          {certificateFiles.length === 0 ? (
            <p className="text-fg-muted">{t('documents.none')}</p>
          ) : (
            <SubmissionFiles certificateId={certificate.certificateId} files={certificateFiles} />
          )}
          <p className="mt-2 text-sm text-fg-muted">{t('documents.note')}</p>
        </Section>

        <Section id="rv-business" title={t('business.title')}>
          {page.business.status === 'ok' ? (
            <dl className="flex flex-col gap-2">
              <Row label={t('business.name')}>
                <bdi>{page.business.businessName ?? t('none')}</bdi>
              </Row>
              <Row label={t('business.store')}>
                <bdi>{page.business.storeName ?? t('none')}</bdi>
              </Row>
            </dl>
          ) : (
            <p className="text-fg-muted">{t(`business.${page.business.status}`)}</p>
          )}
        </Section>

        <Section id="rv-checks" title={t('checks.title')}>
          <ChecksForm {...common} checks={page.checks} canRecord={canReview && !decided} />
        </Section>

        <Section id="rv-scope" title={t('scope.title')}>
          {page.scope === null ? (
            <p className="mb-3 text-fg-muted">{t('scope.none')}</p>
          ) : (
            <dl className="mb-3 flex flex-col gap-2">
              <Row label={t('scope.location')}>
                <bdi>{page.scope.location ?? t('none')}</bdi>
              </Row>
              <Row label={t('scope.scope')}>
                <bdi>{page.scope.scope ?? t('none')}</bdi>
              </Row>
            </dl>
          )}
          {decided ? null : (
            <ScopeForm {...common} recorded={page.scope !== null} canRecord={canReview} />
          )}
        </Section>

        <Section id="rv-confirmation" title={t('confirmation.title')}>
          {page.confirmation === null ? (
            <p className="text-fg-muted">{t('confirmation.none')}</p>
          ) : (
            <p>{t('confirmation.done', { date: page.confirmation.confirmedOn })}</p>
          )}
          {page.confirmation === null &&
          canReview &&
          (!decided || certificate.status === 'approved') &&
          submission.issuer !== null ? (
            (submission.issuer.channels ?? []).length > 0 ? (
              <ConfirmationForm
                {...common}
                issuerName={submission.issuer.displayName}
                channels={submission.issuer.channels ?? []}
              />
            ) : (
              <div className="mt-3">
                <Banner tone="attention">
                  {submission.issuer.state === 'derecognised'
                    ? t('confirmation.no-contact-derecognised', {
                        issuer: submission.issuer.displayName,
                      })
                    : t.rich('confirmation.no-contact', {
                        issuer: submission.issuer.displayName,
                        link: (chunks) => (
                          <a
                            className="text-link underline"
                            href={`/certificates/issuers/${encodeURIComponent(submission.issuer!.issuerId)}`}
                          >
                            {chunks}
                          </a>
                        ),
                      })}
                </Banner>
              </div>
            )
          ) : null}
        </Section>

        <Section id="rv-dups" title={t('duplicates.title')}>
          {page.duplicateHints.length === 0 ? (
            <p className="text-fg-muted">{t('duplicates.none')}</p>
          ) : (
            <>
              <ul className="flex flex-col gap-1">
                {page.duplicateHints.map((hint) => (
                  <li key={`${hint.kind}-${hint.certificateId}`}>
                    <a
                      className="text-link underline wrap-anywhere"
                      href={`/certificates/${hint.certificateId}?reason=duplicate-hint`}
                    >
                      {t(`duplicates.${hint.kind}`, {
                        store: hint.storeName ?? t('duplicates.other-seller'),
                      })}
                    </a>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-sm text-fg-muted">{t('duplicates.hint')}</p>
            </>
          )}
        </Section>

        <Section id="rv-history" title={t('history.title')}>
          {page.history.length === 0 ? (
            <p className="text-fg-muted">{t('history.none')}</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {page.history.map((entry, index) => (
                <li key={index} className="text-sm">
                  {t('history.entry', {
                    from:
                      entry.fromStatus === null
                        ? t('history.started')
                        : wordsFor(tr, 'status', entry.fromStatus),
                    to: wordsFor(tr, 'status', entry.toStatus),
                    by: wordsFor(tr, 'actor', entry.actorKind),
                  })}{' '}
                  <When iso={entry.occurredAt} missing="-" />
                </li>
              ))}
            </ol>
          )}
          {canHistory ? (
            <div className="mt-4 border-t border-line pt-4">
              <h4 className="mb-2 font-medium">{t('full-history.title')}</h4>
              <FullHistory certificateId={certificate.certificateId} csrfToken={csrfToken} />
            </div>
          ) : null}
        </Section>

        <Section id="rv-decision" title={t('decision.heading')}>
          {page.decision !== null ? (
            <p>{t('decision.done', { outcome: wordsFor(tr, 'outcome', page.decision.outcome) })}</p>
          ) : decided ? (
            <p className="text-fg-muted">{t('decision.closed')}</p>
          ) : (
            <DecisionForm
              {...common}
              version={certificate.version}
              reasons={page.reasons}
              canDecide={canDecide}
              checks={page.checks}
              needsScope={
                submission.verificationMode === 'THIRD_PARTY_DOCUMENT' && page.scope === null
              }
              issuerBlocks={issuerBlocks}
              store={store}
              typeName={typeName}
              submissionNo={submission.submissionNo}
              renewal={submission.kind === 'renewal'}
            />
          )}
        </Section>
      </div>
    </ReviewProgress>
  );
}
