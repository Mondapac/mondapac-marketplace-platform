'use client';

import {
  Badge,
  Banner,
  Button,
  FormActionBar,
  Icon,
  LinkButton,
  SettingsPage,
  SettingsSection,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { zonePlace } from './certificate-form.tsx';
import { DocumentList } from './document-list.tsx';
import { certificateProblemOf, type CertificateProblem } from './errors.ts';
import { formatDay } from './format.ts';
import { requirementAnswer } from './requirement-answer.tsx';
import {
  OLD_FILES_FIELD,
  answerPath,
  fieldOfPath,
  filesNotAsked,
  filesOf,
  itemsOf,
  missingFields,
  requirementTitle,
} from './requirements.ts';
import { formPathOf, submitKeyOf } from './status.ts';
import {
  CERTIFICATES_PATH,
  certificatePath,
  typeName,
  type CertificateDetail,
  type CertificateSubmitted,
  type CertificateTypeOption,
} from './types.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';

/** A row of the review: a field the type uses, with its value or "Missing". */
interface ReviewRow {
  readonly field: string;
  readonly label: string;
  /** The language of a label the Market wrote. */
  readonly labelLang?: string | undefined;
  readonly value: ReactNode | null;
  readonly missing: boolean;
  /** The row can be changed on the form (Type cannot). */
  readonly editable: boolean;
}

/**
 * Review and submit (seller certificates design section 8, CS4): every value the seller entered,
 * each with Edit back to its field on the form, and Submit for review. The buttons are only in the
 * bar at the end. While anything is missing Submit stays reachable but unavailable, and the line
 * "Finish {n} items first" links to the first missing item. When the type's requirements changed
 * since the draft was saved, Submit waits until the seller has seen them on the form.
 */
export function CertificateReview({
  detail,
  type,
  zone,
  csrfToken,
}: {
  readonly detail: CertificateDetail;
  readonly type: CertificateTypeOption;
  readonly zone: string | null;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const format = usePanelFormat();
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [serverMissing, setServerMissing] = useState<readonly string[]>([]);
  const [refusedAsChanged, setRefusedAsChanged] = useState(false);
  const [problem, setProblem] = useState<CertificateProblem | null>(null);
  const busy = useRef(false);
  const notices = useRef<HTMLDivElement>(null);

  // Submit is at the end of the page and its refusal is at the top: the focus goes there, which
  // also scrolls to it. A layout effect moves it in the commit that adds the message.
  useLayoutEffect(() => {
    if (problem !== null || refusedAsChanged) notices.current?.focus();
  }, [problem, refusedAsChanged]);

  const { certificate, draft } = detail;
  const id = certificate.certificateId;
  const formPath = formPathOf(certificate);
  const name = typeName(type.names, type.code, locale);
  const self = type.verificationMode === 'SELF_DECLARATION';
  const issuerPending = certificate.status === 'draft-issuer-not-listed';
  const missing = [...new Set([...missingFields(type, detail), ...serverMissing])];
  const items = itemsOf(detail);
  const outdated = refusedAsChanged || detail.requirements?.changed === true;
  const day = (value: string | null) =>
    formatDay((date, options) => format.dateTime(date, options), value);
  const zoneName =
    zone === null ? null : t('certification.form.zone-time', { place: zonePlace(zone) });

  const documents = filesOf(detail.documents, null);
  const oldFiles = filesNotAsked(detail.documents, items);
  const issuer = type.issuers.find((item) => item.issuerId === draft.issuerId);
  const expiry = day(draft.expiryDate);
  const rows: ReviewRow[] = [
    {
      field: 'type',
      label: t('certification.review.row.type'),
      value: name,
      missing: false,
      editable: false,
    },
  ];
  if (self) {
    rows.push(
      {
        field: 'selfDeclared',
        label: t('certification.form.declaration.label'),
        value:
          draft.selfDeclared === true
            ? t('certification.form.declaration.text', { type: name })
            : null,
        missing: missing.includes('selfDeclared'),
        editable: true,
      },
      {
        field: 'selfDeclarationNote',
        label: t('certification.form.declaration.note'),
        value:
          draft.selfDeclarationNote === null ? (
            t('certification.list.none')
          ) : (
            <span dir="auto" className="whitespace-pre-wrap">
              {draft.selfDeclarationNote}
            </span>
          ),
        missing: false,
        editable: true,
      },
    );
  } else {
    if (type.requiresIssuerRegistry) {
      rows.push({
        field: 'issuerId',
        label: t('certification.form.issuer.label'),
        value: issuerPending
          ? t('certification.issuer-request.status.open')
          : (issuer?.displayName ?? null),
        missing: missing.includes('issuerId'),
        editable: true,
      });
    }
    rows.push(
      {
        field: 'certificateNumber',
        label: t('certification.form.number.label'),
        value:
          draft.certificateNumber === null ? null : (
            <span dir="ltr">{draft.certificateNumber}</span>
          ),
        missing: missing.includes('certificateNumber'),
        editable: true,
      },
      {
        field: 'issueDate',
        label: t('certification.form.issue-date.label'),
        value: day(draft.issueDate) ?? t('certification.list.none'),
        missing: missing.includes('issueDate'),
        editable: true,
      },
    );
  }
  if (type.requiresExpiry) {
    rows.push({
      field: 'expiryDate',
      label: t('certification.form.expiry-date.label'),
      value:
        expiry === null
          ? null
          : zoneName === null
            ? t('certification.review.expiry-plain', { date: expiry })
            : t('certification.review.expiry', { date: expiry, zoneName }),
      missing: missing.includes('expiryDate'),
      editable: true,
    });
  }
  for (const item of items) {
    const title = requirementTitle(item, locale);
    const field = answerPath(item.key);
    const answer = requirementAnswer(detail, item, {
      locale,
      confirmed: t('certification.review.row.confirmed'),
      day,
    });
    rows.push({
      field,
      label: title.text,
      labelLang: title.locale,
      value: answer ?? (item.required ? null : t('certification.list.none')),
      missing: missing.includes(field),
      editable: true,
    });
  }
  if (type.requiresDocument || documents.length > 0) {
    rows.push({
      field: 'documents',
      label: t('certification.upload.title'),
      value: documents.length === 0 ? null : <DocumentList documents={documents} named="page" />,
      missing: missing.includes('documents'),
      editable: true,
    });
  }

  if (oldFiles.length > 0) {
    rows.push({
      field: OLD_FILES_FIELD,
      label: t('certification.form.old-files.title'),
      value: <DocumentList documents={oldFiles} named="file" />,
      missing: false,
      editable: true,
    });
  }

  const blocked = outdated || missing.length > 0 || issuerPending;
  const firstMissing = missing[0];

  async function submit() {
    if (busy.current || blocked) return;
    busy.current = true;
    setSubmitting(true);
    setProblem(null);
    const result = await callApi<CertificateSubmitted>(
      'POST',
      `certification/seller/certificates/${id}/submit`,
      undefined,
      csrfToken,
    );
    if (result.ok) {
      toast.success(t('certification.review.submitted'));
      router.push(certificatePath(id));
      router.refresh();
      return;
    }
    busy.current = false;
    setSubmitting(false);
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (result.failure.code === 'certificate.incomplete') {
      setServerMissing(
        (result.failure.details?.fields ?? []).map((field) => fieldOfPath(field.path, items)),
      );
      return;
    }
    if (result.failure.code === 'certificate.requirements-changed') {
      // An admin published new requirements meanwhile: they are read again, and shown on the form.
      setRefusedAsChanged(true);
      router.refresh();
      return;
    }
    const found = certificateProblemOf(result.failure);
    setProblem(found);
    if (found.then === 'reload') router.refresh();
    if (found.then === 'list') router.push(CERTIFICATES_PATH);
  }

  return (
    <SettingsPage
      title={t('certification.review.title')}
      banner={
        <div ref={notices} tabIndex={-1} className="flex scroll-mt-24 flex-col gap-3 outline-none">
          <Banner tone="info">{t('certification.review.banner')}</Banner>
          {outdated ? (
            <Banner tone="attention" title={t('certification.form.requirements-changed.title')}>
              <p>{t('certification.error.requirements-changed')}</p>
              <p className="mt-2">
                <Link href={formPath} className="font-medium underline underline-offset-2">
                  {t('certification.review.changed.action')}
                </Link>
              </p>
            </Banner>
          ) : null}
          {problem === null ? null : (
            <Banner tone="critical">{t(problem.key, { ...problem.values, type: name })}</Banner>
          )}
        </div>
      }
      saveBar={
        <div className="max-md:sticky max-md:bottom-[calc(var(--mp-size-bottom-bar)+env(safe-area-inset-bottom))] max-md:z-10 max-md:-mx-4 max-md:bg-surface max-md:px-4 max-md:pb-3">
          <FormActionBar
            status={
              blocked ? (
                <span id="certificate-submit-blocked" className="text-sm text-fg-secondary">
                  {outdated ? (
                    t('certification.review.changed.blocked')
                  ) : issuerPending ? (
                    t('certification.review.help.issuer-pending')
                  ) : (
                    <Link
                      href={`${formPath}#certificate-${firstMissing ?? ''}`}
                      className="font-medium text-link underline underline-offset-2"
                    >
                      {t('certification.review.help.blocked', { count: missing.length })}
                    </Link>
                  )}
                </span>
              ) : null
            }
          >
            <LinkButton variant="secondary" href={formPath}>
              {t('certification.review.back')}
            </LinkButton>
            <Button
              type="button"
              onClick={() => void submit()}
              loading={submitting}
              loadingLabel={t('certification.review.submitting')}
              softDisabled={blocked}
              aria-describedby={blocked ? 'certificate-submit-blocked' : undefined}
            >
              {t(submitKeyOf(certificate))}
            </Button>
          </FormActionBar>
        </div>
      }
    >
      <SettingsSection title={t('certification.form.title')}>
        <dl className="flex flex-col divide-y divide-line-row">
          {rows.map((row) => (
            <div
              key={row.field}
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 px-5 py-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto]"
            >
              <dt className="text-sm font-medium text-fg-secondary max-sm:col-span-1">
                {row.labelLang === undefined ? (
                  row.label
                ) : (
                  <bdi lang={row.labelLang} className="wrap-anywhere">
                    {row.label}
                  </bdi>
                )}
              </dt>
              <dd className="text-sm text-fg max-sm:col-span-2 max-sm:row-start-2">
                {row.missing || row.value === null ? (
                  <Badge tone="attention">
                    <Icon name="alert-triangle" />
                    {t('certification.review.row.missing')}
                  </Badge>
                ) : (
                  row.value
                )}
              </dd>
              <dd className="text-end max-sm:col-start-2 max-sm:row-start-1">
                {row.editable ? (
                  <Link
                    href={`${formPath}#certificate-${row.field}`}
                    className="text-sm font-medium text-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                    aria-label={t('certification.review.edit-named', { field: row.label })}
                  >
                    {t('certification.review.edit')}
                  </Link>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      </SettingsSection>
    </SettingsPage>
  );
}
