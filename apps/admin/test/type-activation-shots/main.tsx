import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { TypeDetailView } from '../../src/certificates/type-registry/type-detail.tsx';
import type { TypeDetail, TypeProposal } from '../../src/certificates/type-registry/types.ts';
import { StepUpProvider } from '../../src/step-up/step-up.tsx';
import { ReviewPolicyPanel } from '../../src/system-requests/review-policy.tsx';

const ID = '0190a000-0000-7000-8000-0000000000b1';
const proposal = (self: boolean): TypeProposal => ({
  id: 'prop-1',
  proposer: { accountId: 'me' },
  proposedAt: '2026-12-24T01:00:00.000Z',
  state: 'pending',
  version: 1,
  reason: { state: 'given', text: 'Customers keep asking for biodynamic products.' },
  diff: [],
  actions: {
    approve: self ? { allowed: true } : { allowed: false, code: 'review.second-admin-required' },
    reject: { allowed: false, code: 'review.proposer-cannot-reject' },
    withdraw: { allowed: true },
  },
  selfApproval: self
    ? { actionKey: 'certification.type.self-approve', subject: `${ID}:prop-1:1` }
    : null,
});
const type = (over: Partial<TypeDetail>): TypeDetail => ({
  typeId: ID,
  activeIssuers: 1,
  code: 'biodynamic',
  status: 'proposed',
  version: 1,
  published: {
    revisionNo: 1,
    createdAt: '2026-12-24T01:00:00.000Z',
    content: {
      verificationMode: 'THIRD_PARTY_DOCUMENT',
      requiresIssuerRegistry: true,
      requiresDocument: true,
      requiresExpiry: true,
      defaultBasis: 'SELLER_REQUIRED',
      badgeIconKey: 'text',
      locales: {
        'en-AU': {
          name: 'Biodynamic',
          customerDescription: 'The seller holds a biodynamic certificate we have reviewed.',
          claimTerms: ['biodynamic', 'certified biodynamic'],
        },
      },
    },
  },
  pendingRevision: null,
  pendingReactivation: null,
  pendingCreation: null,
  ...over,
});

const view = new URLSearchParams(location.search).get('view') ?? '';
const detail = (body: TypeDetail) => (
  <TypeDetailView
    type={body}
    name="Biodynamic"
    canEdit
    csrfToken="c"
    accountId="me"
    canViewIssuers
    onlyApprover
    canOpenRule
  />
);
const page = view.startsWith('rule') ? (
  <ReviewPolicyPanel
    canManage
    canSeeRequests={false}
    canSeeTypeRule
    canEditTypeRule
    typeEditors={view === 'rule-off' ? 2 : 1}
    csrfToken="c"
    zone="Australia/Brisbane"
  />
) : view === 'reactivation' ? (
  detail(type({ status: 'inactive', pendingReactivation: proposal(true) }))
) : (
  detail(type({ pendingCreation: proposal(view === 'self') }))
);

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <StepUpProvider>
      <main className="mx-auto max-w-5xl p-4 md:p-6">{page}</main>
    </StepUpProvider>
  </NextIntlClientProvider>,
);
