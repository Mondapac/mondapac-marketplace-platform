import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { StateFilter, TypeFilterLine } from '../../src/certificates/issuers/filters.tsx';
import { IssuersTable } from '../../src/certificates/issuers/issuers-table.tsx';
import { NewIssuer } from '../../src/certificates/issuers/new-issuer.tsx';
import { TypeDetailView } from '../../src/certificates/type-registry/type-detail.tsx';
import { TypeNewForm } from '../../src/certificates/type-registry/type-new-form.tsx';
import { TypeRevisionForm } from '../../src/certificates/type-registry/type-revision-form.tsx';
import { TypesTable } from '../../src/certificates/type-registry/types-table.tsx';
import { TypesToolbar } from '../../src/certificates/type-registry/types-toolbar.tsx';
import { DEFAULT_CONDITION_LIMITS } from '../../src/certificates/type-registry/types.ts';
import type {
  ActivityOption,
  TypeContent,
  TypeDetail,
  TypeNewOptions,
  TypeRow,
} from '../../src/certificates/type-registry/types.ts';

const ID = '0190a000-0000-7000-8000-0000000000b1';
const options: TypeNewOptions = {
  locales: ['en-AU'],
  verificationModes: ['THIRD_PARTY_DOCUMENT', 'SELF_DECLARATION'],
  defaultBases: ['SELLER_REQUIRED', 'NOT_APPLICABLE'],
  badgeArtworkKeys: ['text', 'halal'],
  requirementKinds: ['confirmation', 'short-text', 'date', 'choice', 'file'],
  limits: {
    ...DEFAULT_CONDITION_LIMITS,
    codeMinLength: 2,
    codeMaxLength: 32,
    nameMaxLength: 80,
    descriptionMaxLength: 500,
    claimTermsPerLocale: 200,
    claimTermMaxLength: 100,
    reasonMaxLength: 500,
  },
};
const row = (
  code: string,
  name: string,
  status: TypeRow['status'],
  mode: string,
  activeIssuers: number | null,
): TypeRow => ({
  typeId: `0190a000-0000-7000-8000-${String(code.length).padStart(12, '0')}`,
  code,
  status,
  verificationMode: mode,
  version: 1,
  publishedRevisionNo: 1,
  names: { 'en-AU': name },
  pending: [],
  activeIssuers,
});
const rows = [
  row('halal', 'Halal', 'active', 'THIRD_PARTY_DOCUMENT', 3),
  row('organic', 'Organic', 'active', 'THIRD_PARTY_DOCUMENT', 0),
  row('biodynamic', 'Biodynamic', 'proposed', 'THIRD_PARTY_DOCUMENT', 0),
  row('kosher', 'Kosher', 'inactive', 'THIRD_PARTY_DOCUMENT', 0),
  row('zorbex', 'Zorbex', 'active', 'SELF_DECLARATION', null),
];
const proposed = (account: string): TypeDetail => ({
  typeId: ID,
  code: 'organic',
  status: 'proposed',
  activeIssuers: account === 'me' ? 1 : 0,
  version: 1,
  published: {
    revisionNo: 1,
    createdAt: '2026-11-22T01:00:00.000Z',
    content: {
      verificationMode: 'THIRD_PARTY_DOCUMENT',
      requiresIssuerRegistry: true,
      requiresDocument: true,
      requiresExpiry: true,
      defaultBasis: 'SELLER_REQUIRED',
      autoApproveSelfDeclaration: false,
      badgeIconKey: 'text',
      locales: {
        'en-AU': {
          name: 'Organic',
          customerDescription:
            'The seller holds an organic certificate from a certifying body that the platform has reviewed.',
          claimTerms: ['organic', 'certified organic'],
        },
      },
    },
  },
  pendingRevision: null,
  pendingReactivation: null,
  pendingCreation: {
    id: 'prop-1',
    proposer: { accountId: account },
    proposedAt: '2026-11-22T01:00:00.000Z',
    state: 'pending',
    version: 1,
    reason: { state: 'given', text: 'Customers keep asking for organic products.' },
    diff: [],
    actions:
      account === 'me'
        ? {
            approve: { allowed: false, code: 'review.second-admin-required' },
            reject: { allowed: false, code: 'review.proposer-cannot-reject' },
            withdraw: { allowed: true },
          }
        : {
            approve: { allowed: true },
            reject: { allowed: true },
            withdraw: { allowed: false, code: 'review.not-proposer' },
          },
  },
});

// The conditions of a type (certificate structure PR 1.2), in two languages.
const activities: readonly ActivityOption[] = [
  { id: 'a1', name: 'Butcher', active: true },
  { id: 'a2', name: 'Abattoir', active: true },
  { id: 'a3', name: 'Food manufacturer', active: true },
];
const conditions: TypeContent = {
  verificationMode: 'THIRD_PARTY_DOCUMENT',
  requiresIssuerRegistry: true,
  requiresDocument: true,
  requiresExpiry: true,
  defaultBasis: 'SELLER_REQUIRED',
  autoApproveSelfDeclaration: false,
  badgeIconKey: 'halal',
  eligibleActivityIds: ['a1', 'a2'],
  maxValidityMonths: 12,
  minDaysLeft: 30,
  reminderDays: [30, 14, 1],
  requirements: [
    {
      key: 'site',
      kind: 'short-text',
      required: true,
      locales: {
        'en-AU': {
          title: 'Slaughter site or facility named on the certificate',
          help: 'Write it exactly as the certificate shows it.',
        },
        ar: { title: 'موقع الذبح المذكور في الشهادة', help: 'اكتبه كما يظهر في الشهادة.' },
      },
      choices: [],
    },
    {
      key: 'stunning',
      kind: 'choice',
      required: true,
      locales: { 'en-AU': { title: 'Stunning method' }, ar: { title: 'طريقة التدويخ' } },
      choices: [
        { key: 'none', labels: { 'en-AU': 'No stunning', ar: 'بدون تدويخ' } },
        { key: 'reversible', labels: { 'en-AU': 'Reversible stunning', ar: 'تدويخ عكسي' } },
      ],
    },
    {
      key: 'scope',
      kind: 'file',
      required: false,
      locales: { 'en-AU': { title: 'Scope annex' }, ar: { title: 'ملحق النطاق' } },
      choices: [],
    },
  ],
  reviewChecks: [
    { key: 'check-1', text: 'The logo and the signature match the issuer.' },
    { key: 'check-2', text: 'The scope covers what the seller sells.' },
  ],
  locales: {
    'en-AU': {
      name: 'Halal',
      customerDescription: 'The seller holds a halal certificate that the platform has reviewed.',
      claimTerms: ['halal'],
      sellerGuide:
        'Send the full certificate, every page.\nThe name on it must match your business name.',
    },
    ar: {
      name: 'حلال',
      customerDescription: 'لدى البائع شهادة حلال راجعتها المنصة.',
      claimTerms: ['حلال'],
      sellerGuide: 'أرسل الشهادة كاملة بجميع صفحاتها.',
    },
  },
};
const live = (waiting: boolean): TypeDetail => ({
  typeId: ID,
  activeIssuers: 2,
  code: 'halal',
  status: 'active',
  version: 4,
  published: { revisionNo: 4, createdAt: '2026-11-22T01:00:00.000Z', content: conditions },
  pendingReactivation: null,
  pendingRevision: waiting
    ? {
        id: 'prop-2',
        proposedAt: '2026-11-23T01:00:00.000Z',
        state: 'pending',
        version: 1,
        reason: { state: 'given', text: 'Bakeries ask for it.' },
        diff: [
          { path: 'requirements.site.required', before: true, after: false, relaxes: true },
          { path: 'maxValidityMonths', before: '12', after: '24', relaxes: true },
          { path: 'eligibleActivities.a3', before: false, after: true, relaxes: true },
          { path: 'reminderDays', before: '30, 14, 1', after: '60, 30', relaxes: false },
        ],
        actions: {
          approve: { allowed: true },
          reject: { allowed: true },
          withdraw: { allowed: false },
        },
      }
    : null,
});

const view = new URLSearchParams(location.search).get('view') ?? 'new';
const body =
  view === 'list' ? (
    <div className="flex flex-col gap-4">
      <TypesToolbar canEdit closed={false} />
      <TypesTable rows={rows} canViewIssuers />
    </div>
  ) : view === 'no-issuer' ? (
    <TypeDetailView
      type={{ ...proposed('me'), status: 'active', activeIssuers: 0, pendingCreation: null }}
      name="Organic"
      canEdit
      canViewPolicy
      canViewIssuers
      csrfToken="c"
    />
  ) : view === 'type-issuers' ? (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <NewIssuer
          types={[{ typeId: ID, code: 'organic', names: { en: 'Organic' } }]}
          typeNames={new Map([['organic', 'Organic']])}
          csrfToken="c"
        />
        <StateFilter active={null} typeId={ID} />
      </div>
      <TypeFilterLine name="Organic" state={null} />
      <IssuersTable rows={[]} typeNames={new Map()} morePages={false} filtered zone="UTC" />
    </div>
  ) : view === 'proposed-other' ? (
    <TypeDetailView
      type={proposed('someone-else')}
      name="Organic"
      canEdit
      csrfToken="c"
      accountId="me"
      canViewIssuers
    />
  ) : view === 'proposed' ? (
    <TypeDetailView
      type={proposed('me')}
      name="Organic"
      canEdit
      csrfToken="c"
      accountId="me"
      canViewIssuers
    />
  ) : view === 'edit' ? (
    <TypeRevisionForm
      type={live(false)}
      activities={activities}
      artworkKeys={options.badgeArtworkKeys}
      csrfToken="c"
    />
  ) : view === 'detail' ? (
    <TypeDetailView
      type={live(true)}
      name="Halal"
      canEdit
      csrfToken="c"
      accountId="me"
      activities={activities}
    />
  ) : (
    <TypeNewForm options={options} activities={activities} csrfToken="c" />
  );

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-4xl p-4 md:p-6">
      <h1 className="mb-4 text-2xl font-semibold">{messages.certificates.title}</h1>
      {view === 'new' ? (
        <h2 className="mb-2 text-xl font-semibold">{messages.certificates.types.fields.title}</h2>
      ) : null}
      {body}
    </main>
  </NextIntlClientProvider>,
);
