import { COURIER_INVOICE_BODY_LIMIT, isCourierInvoiceUploadRequest } from '../src/configure-app';
import { MAX_INVOICE_BASE64_LENGTH } from '../src/modules/shipping/application/courier-invoice-file-flow';

// Which requests get the larger body of a fleet's invoice file: the two routes that carry one, as
// POST, only with an admin session cookie and the CSRF header.

const PATH = '/shipping/admin/courier-invoices';
const HEADERS = { cookie: '__Host-session-admin-AU=token', 'x-csrf-token': 'csrf' };

describe('courier invoice body route', () => {
  it.each([PATH, `${PATH}/`, `${PATH}/file-columns`, `${PATH}/file-columns?x=1`])(
    'gives the file body to POST %s of an admin session',
    (url) => {
      expect(isCourierInvoiceUploadRequest('POST', url, HEADERS)).toBe(true);
    },
  );

  it.each([
    ['GET', PATH, HEADERS],
    ['POST', undefined, HEADERS],
    ['POST', `${PATH}/01990000-0000-7000-8000-000000000001`, HEADERS],
    ['POST', `${PATH}/file-columns/extra`, HEADERS],
    ['POST', '/shipping/admin/fleet-selection', HEADERS],
    ['POST', PATH, { cookie: HEADERS.cookie }],
    ['POST', PATH, { 'x-csrf-token': 'csrf' }],
    ['POST', PATH, { ...HEADERS, cookie: '__Host-session-seller-AU=token' }],
    ['POST', PATH, undefined],
  ])('does not give it to %s %s', (method, url, headers) => {
    expect(isCourierInvoiceUploadRequest(method, url, headers)).toBe(false);
  });

  it('takes the largest file with its mapping within the body limit', () => {
    const limit = Number(/^(\d+)kb$/.exec(COURIER_INVOICE_BODY_LIMIT)?.[1]) * 1024;
    expect(MAX_INVOICE_BASE64_LENGTH + 64 * 1024).toBeLessThanOrEqual(limit);
  });
});
