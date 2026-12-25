import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { OfferBadges } from '../../src/catalog/offer-badges.tsx';
import { CertificateForm } from '../../src/certificates/certificate-form.tsx';
import { CertificateReview } from '../../src/certificates/certificate-review.tsx';
import { CertificateStatusPage } from '../../src/certificates/certificate-status.tsx';
import { CertificateRequirements } from '../../src/certificates/certificate-requirements.tsx';
import { CertificatesList } from '../../src/certificates/certificates-list.tsx';
import type {
  CertificateActivities,
  CertificateDetail,
  CertificateRequirementsState,
  CertificateSummary,
  CertificateTypeOption,
} from '../../src/certificates/types.ts';

const ID = '0190a000-0000-7000-8000-0000000000a1';
const type = (code: string, name: string, issuers: readonly string[]): CertificateTypeOption => ({
  code,
  names: { en: name },
  verificationMode: 'THIRD_PARTY_DOCUMENT',
  requiresIssuerRegistry: true,
  requiresDocument: true,
  requiresExpiry: true,
  issuers: issuers.map((displayName, n) => ({ issuerId: `${code}-${n}`, displayName })),
});
const certificate: CertificateSummary = {
  certificateId: ID,
  typeCode: 'organic',
  status: 'draft',
  recordStatus: 'draft',
  submitBy: null,
  editable: true,
  deletable: true,
  withdrawable: false,
  createdAt: '2026-12-20T00:00:00.000Z',
  lastChangedAt: '2026-12-20T01:00:00.000Z',
};
const halal = type('halal', 'Halal', ['Sample Halal Certifier']);
const organic = type('organic', 'Organic', []);
const BUTCHER = 'activity-butcher';
const BAKERY = 'activity-bakery';
const activities: CertificateActivities = {
  held: ['Butcher'],
  names: { [BUTCHER]: 'Butcher', [BAKERY]: 'Bakery' },
  canAskForChange: true,
};
// A type with every kind of condition.
const full: CertificateTypeOption = {
  ...type('kosher', 'Kosher', ['Sample Kosher Authority', 'Second Certifier of Brisbane']),
  guides: {
    en: 'You need a current certificate from an accepted issuer, in your business name.\nKeep the original: we may ask to see it.',
  },
  minDaysLeft: 14,
  maxValidityMonths: 12,
  eligibleActivityIds: [BUTCHER, BAKERY],
  eligibility: 'eligible',
  requirements: [
    {
      key: 'mixed',
      kind: 'choice',
      required: true,
      locales: {
        en: {
          title: 'Do you also handle non-kosher meat?',
          help: 'Think of storage, knives and boards.',
        },
      },
      choices: [
        { key: 'yes', labels: { en: 'Yes' } },
        { key: 'no', labels: { en: 'No' } },
      ],
    },
    {
      key: 'suppliers',
      kind: 'file',
      required: false,
      locales: { en: { title: 'Supplier list', help: null } },
      choices: [],
    },
  ],
};
const vegan: CertificateTypeOption = {
  ...type('vegan', 'Vegan', []),
  verificationMode: 'SELF_DECLARATION',
  requiresIssuerRegistry: false,
  requiresDocument: false,
  requiresExpiry: false,
};
const many = Array.from({ length: 9 }, (_, n) =>
  type(`sample-${n}`, `Sample certificate ${n + 1}`, ['Sample Certifier']),
);
const approved: CertificateSummary = {
  ...certificate,
  certificateId: 'a',
  typeCode: 'halal',
  status: 'approved',
  issuerName: 'Sample Halal Certifier',
  validUntil: '2027-06-30',
};
const view = new URLSearchParams(location.search).get('view') ?? 'list';

const list = (
  types: readonly CertificateTypeOption[],
  rows: readonly CertificateSummary[] = [],
  canManage = true,
) => (
  <CertificatesList
    list={{ certificates: rows, nextAfterId: null }}
    options={{ types }}
    activities={activities}
    account="approved"
    canManage={canManage}
    zone="Australia/Brisbane"
  />
);
const requirements = (
  of: CertificateTypeOption,
  existing: CertificateSummary | null = null,
  canManage = true,
) => (
  <CertificateRequirements
    type={of}
    existing={existing}
    activities={activities}
    canManage={canManage}
    csrfToken="c"
  />
);
const form = (suggestIssuer: boolean) => (
  <CertificateForm
    detail={{
      certificate,
      draft: {
        issuerId: null,
        certificateNumber: null,
        issueDate: null,
        expiryDate: null,
        selfDeclared: null,
        selfDeclarationNote: null,
      },
      documents: [],
    }}
    type={organic}
    canManage
    zone="Australia/Brisbane"
    csrfToken="c"
    suggestIssuer={suggestIssuer}
  />
);
// The form with the type's own requirements (PR 1.5): every kind of answer.
const asks: CertificateTypeOption = {
  ...full,
  requirements: [
    ...(full.requirements ?? []),
    {
      key: 'site',
      kind: 'short-text',
      required: true,
      locales: {
        en: { title: 'Name of the site it covers', help: 'As written on the certificate.' },
      },
      choices: [],
    },
    {
      key: 'audit',
      kind: 'date',
      required: false,
      locales: { en: { title: 'Date of the last audit', help: null } },
      choices: [],
    },
    {
      key: 'original',
      kind: 'confirmation',
      required: true,
      locales: { en: { title: 'You keep the original certificate at your store', help: null } },
      choices: [],
    },
  ],
};
const limits = {
  mediaTypes: ['image/jpeg', 'image/png', 'application/pdf'],
  maxBytes: 10 * 1024 * 1024,
  maxFiles: 10,
  maxFilesPerRequirement: 3,
  maxPdfPages: 20,
  draftQuotaBytes: 200 * 1024 * 1024,
};
const file = (documentId: string, requirementKey: string | null, pageCount: number) => ({
  documentId,
  position: 1,
  mediaType: 'application/pdf',
  byteSize: 840_000,
  pageCount,
  createdAt: '2026-12-20T01:00:00.000Z',
  requirementKey,
});
const answers = { mixed: 'no', site: 'North kitchen', audit: '2026-10-12', original: true };
const filled = (
  over: Partial<CertificateSummary> = {},
  requirements: Partial<CertificateRequirementsState> = {},
  documents: CertificateDetail['documents'] = [file('d1', null, 2), file('d2', 'suppliers', 1)],
): CertificateDetail => ({
  certificate: { ...certificate, typeCode: 'kosher', ...over },
  draft: {
    issuerId: 'kosher-0',
    certificateNumber: 'KC-20418',
    issueDate: '2026-09-01',
    expiryDate: '2027-08-31',
    selfDeclared: null,
    selfDeclarationNote: null,
  },
  documents,
  requirements: {
    publishedRevisionId: 'r2',
    seenRevisionId: 'r2',
    changed: false,
    changes: [],
    items: asks.requirements ?? [],
    answers,
    ...requirements,
  },
});
const apply = (detail: CertificateDetail, canManage = true) => (
  <CertificateForm
    detail={detail}
    type={asks}
    canManage={canManage}
    zone="Australia/Brisbane"
    limits={limits}
    csrfToken="c"
  />
);
const changed = {
  seenRevisionId: 'r1',
  changed: true,
  changes: [
    { key: 'site', change: 'added' },
    { key: 'original', change: 'changed' },
    { key: 'gone', change: 'removed' },
  ],
  answers: { mixed: 'no', audit: '2026-10-12' },
};
const review = (detail: CertificateDetail) => (
  <CertificateReview detail={detail} type={asks} zone="Australia/Brisbane" csrfToken="c" />
);
const scenes: Record<string, () => ReactNode> = {
  list: () => list([halal, full, organic, vegan], [approved]),
  empty: () => list([halal, full, organic]),
  many: () => list(many),
  nothing: () => list([halal, { ...full, eligibility: 'not-eligible' }], [approved]),
  'view-only': () => list([halal, full], [], false),
  needs: () => requirements(full),
  'needs-no-issuer': () => requirements(organic),
  'needs-closed': () =>
    requirements({ ...full, eligibleActivityIds: [BAKERY], eligibility: 'not-eligible' }),
  'needs-exists': () => requirements(halal, approved),
  'needs-view-only': () => requirements(halal, null, false),
  'needs-self': () => requirements(vegan),
  badges: () => (
    <OfferBadges
      offerId="o"
      csrfToken="c"
      tags={[]}
      choices={[{ typeCode: 'halal', name: 'Halal' }]}
      toEarn={[
        { typeCode: 'kosher', name: 'Kosher', selfDeclared: false },
        { typeCode: 'organic', name: 'Organic', selfDeclared: false },
        { typeCode: 'vegan', name: 'Vegan', selfDeclared: true },
      ]}
      names={{}}
      canEdit
    />
  ),
  suggest: () => form(true),
  form: () => form(false),
  apply: () => apply(filled()),
  // Review was pressed with two items missing (run.mjs presses it).
  'apply-missing': () => apply(filled({}, { answers: { original: true } }, [file('d1', null, 2)])),
  'apply-changed': () => apply(filled({}, changed, [file('d1', null, 2), file('d3', 'gone', 1)])),
  'apply-renew': () =>
    apply(
      filled({ status: 'approved-expiring', deletable: false, validUntil: '2027-01-14' }, changed),
    ),
  'apply-view-only': () => apply(filled(), false),
  'review-answers': () => review(filled()),
  'review-changed': () => review(filled({}, changed)),
  'status-answers': () => (
    <CertificateStatusPage
      detail={filled({
        status: 'awaiting-review',
        editable: false,
        deletable: false,
        withdrawable: true,
      })}
      type={asks}
      canManage
      account="approved"
      zone="Australia/Brisbane"
      csrfToken="c"
    />
  ),
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
    <main className="mx-auto max-w-4xl p-4 md:p-6">{scenes[view]?.()}</main>
  </NextIntlClientProvider>,
);
