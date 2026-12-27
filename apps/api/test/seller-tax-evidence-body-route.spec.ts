import { isTaxEvidenceUploadRequest } from '../src/configure-app';

// Which requests get the larger body of a tax document (the evidence of a tax registration, a letter of
// the tax adviser): the two routes that carry one, as POST, only with an admin session cookie and the CSRF header.

const PATH = '/sellers/admin/01990000-0000-7000-8000-000000000001/tax-registration/evidence';
const LETTERS = '/tax/admin/adviser-letters';
const HEADERS = { cookie: '__Host-session-admin-AU=token', 'x-csrf-token': 'csrf' };

describe('tax evidence body route', () => {
  it.each([PATH, `${PATH}/`, `${PATH}?x=1`, LETTERS, `${LETTERS}/`])(
    'gives the file body to POST %s',
    (url) => {
      expect(isTaxEvidenceUploadRequest('POST', url, HEADERS)).toBe(true);
    },
  );

  it.each([
    ['GET', PATH, HEADERS],
    ['GET', LETTERS, HEADERS],
    ['POST', `${LETTERS}/01990000-0000-7000-8000-000000000001`, HEADERS],
    ['POST', '/tax/admin/adviser-answers', HEADERS],
    ['POST', LETTERS, { ...HEADERS, cookie: '__Host-session-seller-AU=token' }],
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
