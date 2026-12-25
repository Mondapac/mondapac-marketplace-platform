import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { OfferBadges } from '../../src/catalog/offer-badges.tsx';
import { CertificateForm } from '../../src/certificates/certificate-form.tsx';
import { CertificateRequirements } from '../../src/certificates/certificate-requirements.tsx';
import { CertificatesList } from '../../src/certificates/certificates-list.tsx';
import type {
  CertificateActivities,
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
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
    <main className="mx-auto max-w-4xl p-4 md:p-6">{scenes[view]?.()}</main>
  </NextIntlClientProvider>,
);
