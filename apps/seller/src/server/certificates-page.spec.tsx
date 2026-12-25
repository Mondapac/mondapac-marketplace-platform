import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The requirements page and the activity names behind it. The session and the API read are doubles.

const mocks = vi.hoisted(() => ({ requireSession: vi.fn(), serverGet: vi.fn() }));

vi.mock('./session.ts', () => ({ requireSession: mocks.requireSession }));
vi.mock('./server-fetch.ts', () => ({ serverGet: mocks.serverGet }));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), useRouter: () => ({}) }));
vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve((key: string) => key),
  getLocale: () => Promise.resolve('en-AU'),
}));
vi.mock('./settings-shell.tsx', () => ({
  SettingsShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('./certificate-page-failure.tsx', () => ({
  CertificatePageFailure: ({ page }: { page: { kind: string } }) => <p data-failure={page.kind} />,
}));
vi.mock('../certificates/certificate-requirements.tsx', () => ({
  CertificateRequirements: (props: Record<string, unknown>) => (
    <section data-props={JSON.stringify(props)} />
  ),
}));

import CertificateRequirementsPage from '../../app/(shell)/settings/certificates/requirements/[typeCode]/page.tsx';
import type { CertificateOptions } from '../certificates/types.ts';
import { readCertificateActivities } from './certificates-page.ts';
import type { SellerSession } from './session.ts';

const KEYS = [
  'certification.own-certificate.view',
  'catalog.own-product.edit',
  'sellers.business-identity.edit',
];
const session = (over: Partial<SellerSession> = {}) =>
  ({
    sellerAccessState: 'approved',
    permissionKeys: KEYS,
    csrfToken: 'csrf',
    ...over,
  }) as SellerSession;
const type = {
  code: 'sample',
  names: { en: 'Sample' },
  verificationMode: 'THIRD_PARTY_DOCUMENT',
  requiresIssuerRegistry: true,
  requiresDocument: true,
  requiresExpiry: true,
  issuers: [],
};
const limited: CertificateOptions = { types: [{ ...type, eligibleActivityIds: ['a1'] }] };
const assigned = { mainActivityId: 'a1', extraActivityIds: ['gone', 'a2'] };
const answers: Record<string, unknown> = {
  'certification/seller/certificates?limit=50': {
    certificates: [{ certificateId: 'c1', typeCode: 'sample', status: 'draft' }],
    nextAfterId: null,
  },
  'certification/seller/certificate-options': limited,
  'catalog/own/business-activities': {
    defaultLocale: 'en',
    items: [
      { id: 'a1', code: 'butcher', names: { en: 'Butcher' } },
      { id: 'a2', code: 'bakery', names: { en: 'Bakery' } },
    ],
  },
  'sellers/own-activity-requests': { assigned, open: null, latest: [] },
  'sellers/my-file/activities': { requested: null, assigned },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireSession.mockResolvedValue({ kind: 'ok', session: session() });
  mocks.serverGet.mockImplementation((path: string) =>
    Promise.resolve(
      answers[path] === undefined ? { kind: 'unavailable' } : { kind: 'ok', body: answers[path] },
    ),
  );
});

describe('readCertificateActivities', () => {
  it('reads nothing when every type is open to every seller', async () => {
    const read = await readCertificateActivities(session(), { types: [type] }, 'en-AU');
    expect(read).toEqual({ held: [], names: {}, canAskForChange: true });
    expect(mocks.serverGet).not.toHaveBeenCalled();
  });

  it.each([
    ['an approved seller', session(), 'sellers/own-activity-requests', true],
    [
      'a seller in setup',
      session({ sellerAccessState: 'pending' }),
      'sellers/my-file/activities',
      false,
    ],
  ])('names the activities of %s, without one no longer offered', async (_n, who, path, ask) => {
    expect(await readCertificateActivities(who, limited, 'en-AU')).toEqual({
      held: ['Butcher', 'Bakery'],
      names: { a1: 'Butcher', a2: 'Bakery' },
      canAskForChange: ask,
    });
    expect(mocks.serverGet).toHaveBeenCalledWith(path, { timeoutMs: 2000 });
  });

  it('leaves the names out for a member without the keys, or when a read fails', async () => {
    const viewer = session({ permissionKeys: ['certification.own-certificate.view'] });
    const none = { held: [], names: {}, canAskForChange: false };
    expect(await readCertificateActivities(viewer, limited, 'en-AU')).toEqual(none);
    expect(mocks.serverGet).not.toHaveBeenCalled();
    mocks.serverGet.mockResolvedValue({ kind: 'unavailable' });
    expect(await readCertificateActivities(session(), limited, 'en-AU')).toEqual({
      ...none,
      canAskForChange: true,
    });
  });
});

describe('the requirements page', () => {
  const html = async (typeCode: string) =>
    renderToStaticMarkup(
      await CertificateRequirementsPage({ params: Promise.resolve({ typeCode }) }),
    );

  it("gives the type and the seller's open certificate of it", async () => {
    const page = await html('sample');
    expect(page).toContain('data-props');
    expect(page).toContain('c1');
    expect(page).toContain('Butcher');
  });

  it('says a code that is not an open type is gone, and reports a failed read', async () => {
    expect(await html('other')).toContain('data-failure="not-found"');
    mocks.serverGet.mockResolvedValue({ kind: 'unavailable' });
    expect(await html('sample')).toContain('data-failure="unavailable"');
  });
});
