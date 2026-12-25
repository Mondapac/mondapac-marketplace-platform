import { isTaxEvidenceUploadRequest } from '../src/configure-app';

// Which requests get the larger body of a tax registration's evidence file: the one route that
// carries it, as POST, only with an admin session cookie and the CSRF header.

const PATH = '/sellers/admin/01990000-0000-7000-8000-000000000001/tax-registration/evidence';
const HEADERS = { cookie: '__Host-session-admin-AU=token', 'x-csrf-token': 'csrf' };

describe('tax evidence body route', () => {
  it.each([PATH, `${PATH}/`, `${PATH}?x=1`])('gives the file body to POST %s', (url) => {
    expect(isTaxEvidenceUploadRequest('POST', url, HEADERS)).toBe(true);
  });

  it.each([
    ['GET', PATH, HEADERS],
    ['POST', undefined, HEADERS],
    ['POST', `${PATH}/01990000-0000-7000-8000-000000000001`, HEADERS],
    ['POST', PATH.replace('evidence', 'drafts'), HEADERS],
    ['POST', '/sellers/admin/x/tax-registration/evidence', HEADERS],
    ['POST', PATH, { cookie: HEADERS.cookie }],
    ['POST', PATH, { 'x-csrf-token': 'csrf' }],
    ['POST', PATH, { ...HEADERS, cookie: '__Host-session-seller-AU=token' }],
    ['POST', PATH, undefined],
  ])('does not give it to %s %s', (method, url, headers) => {
    expect(isTaxEvidenceUploadRequest(method, url, headers)).toBe(false);
  });
});
