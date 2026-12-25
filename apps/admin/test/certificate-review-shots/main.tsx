import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ReviewView } from '../../src/certificates/review/review-view.tsx';
import { QueueDemo } from '../certificate-queue-shots/demo.tsx';
import type { ReviewPage } from '../../src/certificates/review/types.ts';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const page: ReviewPage = {
  certificate: {
    certificateId: id(1),
    sellerId: id(300),
    typeCode: 'halal',
    status: 'awaiting-review',
    version: 4,
    createdAt: '2026-11-01T00:00:00Z',
  },
  submission: {
    submissionId: id(2),
    submissionNo: 2,
    kind: 'resubmission',
    pending: true,
    verificationMode: 'third-party-document',
    requiresDocument: true,
    requiresExpiry: true,
    issuer: {
      issuerId: id(5),
      displayName: 'Halal Certification Authority',
      state: 'closed-to-new',
    },
    certificateNumber: 'HC-2026-0042',
    issueDate: '2026-01-01',
    expiryDate: '2027-01-01',
    selfDeclared: null,
    selfDeclarationNote: null,
    submittedZone: 'Australia/Brisbane',
    submittedAt: '2026-11-09T01:00:00Z',
  },
  documents: [{ position: 0, mediaType: 'application/pdf', byteSize: 1258291, pageCount: 2 }],
  checks: [
    { code: 'number-readable', required: true, result: null, recordedAt: null },
    { code: 'seal', required: true, result: 'done', recordedAt: '2026-11-09T02:00:00Z' },
    { code: 'expiry', required: false, result: 'problem', recordedAt: '2026-11-09T02:00:00Z' },
  ],
  scope: null,
  confirmation: null,
  reasons: {
    'changes-requested': [{ code: 'unreadable', check: null, nextStep: 'Send a clearer scan' }],
    declined: [{ code: 'not-accepted', check: null, nextStep: 'Use an accepted issuer' }],
  },
  duplicateHints: [{ kind: 'number', certificateId: id(9), storeName: null }],
  business: {
    status: 'ok',
    businessName: 'Logan Road Grocer Pty Ltd',
    storeName: 'Logan Road Grocer',
  },
  history: [
    {
      fromStatus: null,
      toStatus: 'awaiting-review',
      occurredAt: '2026-11-09T01:00:00Z',
      actorKind: 'seller',
      reasonCode: null,
    },
  ],
  decision: null,
};
const file = (n: number, requirementKey: string | null) => ({
  documentId: id(20 + n),
  position: n,
  mediaType: 'application/pdf',
  byteSize: 1258291,
  pageCount: 2,
  requirementKey,
});
const asked = (key: string, kind: string, title: string, answer: string | boolean | null) => ({
  key,
  kind,
  required: true,
  locales: { en: { title } },
  choices: [],
  answered: answer !== null,
  answer,
});
/** A type with requirements and extra checks (certificate structure PR 1.6). */
const conditions: ReviewPage = {
  ...page,
  submission: {
    ...page.submission,
    verificationMode: 'THIRD_PARTY_DOCUMENT',
    issuer: { issuerId: id(5), displayName: 'Halal Certification Authority', state: 'active' },
    requirements: [
      {
        ...asked('non-halal', 'choice', 'Do you also handle non-halal meat?', 'no'),
        choices: [
          { key: 'yes', labels: { en: 'Yes' } },
          { key: 'no', labels: { en: 'No' } },
        ],
      },
      asked(
        'separation',
        'short-text',
        'How do you keep halal and non-halal products apart in storage, preparation and delivery?',
        'We only stock halal products. Deliveries are checked at the back door before they go into the cold room.',
      ),
      asked('plan', 'confirmation', 'We follow a written food safety plan', true),
      asked('audit', 'date', 'Date of the last audit', '2026-05-31'),
      { ...asked('suppliers', 'file', 'Supplier list', null), answered: true },
      { ...asked('note', 'short-text', 'Anything else we should know', null), required: false },
    ],
  },
  documents: [file(1, null), file(2, 'suppliers'), file(3, 'suppliers')],
  checks: [
    { code: 'holder-name', required: true, result: 'done', recordedAt: '2026-11-09T02:00:00Z' },
    { code: 'dates', required: true, result: 'done', recordedAt: '2026-11-09T02:00:00Z' },
    { code: 'issuer-enquiry', required: false, result: null, recordedAt: null },
    {
      code: 'type-check-premises',
      required: true,
      text: 'The certificate names the products or premises it covers',
      result: null,
      recordedAt: null,
    },
    {
      code: 'type-check-slaughter',
      required: true,
      text: 'The slaughter method on the certificate is one we accept',
      result: 'problem',
      recordedAt: '2026-11-09T02:00:00Z',
    },
  ],
  scope: { location: 'Brisbane QLD', scope: 'Fresh meat', recordedAt: '2026-11-09T02:00:00Z' },
  duplicateHints: [],
};
const view = new URLSearchParams(location.search).get('view') ?? 'review';
const names = new Map([['halal', 'Halal']]);

function Body() {
  if (view === 'queue') {
    return (
      <QueueDemo
        rows={[
          {
            certificateId: id(1),
            version: 4,
            submissionId: id(2),
            submissionNo: 2,
            kind: 'resubmission',
            typeCode: 'halal',
            sellerId: id(300),
            storeName: 'Logan Road Grocer',
            issuerName: 'Halal Certification Authority',
            submittedAt: '2026-11-09T01:00:00Z',
            actions: ['open', 'decide'],
          },
        ]}
        typeNames={names}
      />
    );
  }
  return (
    <ReviewView
      page={view === 'conditions' ? conditions : page}
      typeName="Halal"
      canReview
      canDecide
      csrfToken="t"
    />
  );
}
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <h1 className="mb-4 text-2xl font-semibold">{messages.certificates.title}</h1>
      <Body />
    </main>
  </NextIntlClientProvider>,
);
