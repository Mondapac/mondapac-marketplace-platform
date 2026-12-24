import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { CertificateForm } from '../../src/certificates/certificate-form.tsx';
import { CertificatesList } from '../../src/certificates/certificates-list.tsx';
import type { CertificateSummary, CertificateTypeOption } from '../../src/certificates/types.ts';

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
const scenes = {
  // One type is ready and one has no issuer.
  one: [halal, organic],
  // No type has an issuer yet.
  none: [type('halal', 'Halal', []), organic],
};
const view = new URLSearchParams(location.search).get('view') ?? 'one';

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
    <main className="mx-auto max-w-4xl p-4 md:p-6">
      {view === 'suggest' || view === 'form' ? (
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
          suggestIssuer={view === 'suggest'}
        />
      ) : (
        <CertificatesList
          list={{ certificates: [], nextAfterId: null }}
          options={{ types: view === 'none' ? scenes.none : scenes.one }}
          account="approved"
          canManage
          zone="Australia/Brisbane"
          csrfToken="c"
          startOpen
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
