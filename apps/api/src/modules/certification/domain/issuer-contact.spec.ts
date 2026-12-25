import {
  isIssuerContactKind,
  issuerContactValueIn,
  type IssuerContactKind,
} from './issuer-contact';

describe('issuer contacts (design 3.2 rule 7)', () => {
  it.each<[IssuerContactKind, string, string]>([
    ['email-domain', ' Certifier.Example.ORG ', 'certifier.example.org'],
    ['email-domain', '@certifier.example', 'certifier.example'],
    ['email-domain', 'live-halal.com.au', 'live-halal.com.au'],
    ['phone', '+61 (7) 5550-0000', '+61755500000'],
    ['phone', '1300 000 000', '1300000000'],
    ['web-page', 'certifier.example/verify', 'https://certifier.example/verify'],
    ['web-page', 'HTTPS://Certifier.Example/A?b=1#top', 'https://certifier.example/A?b=1'],
    // A Cyrillic "а" in the name is shown for what it is.
    ['web-page', 'https://h\u0430lal.example/', 'https://xn--hlal-53d.example/'],
  ])('stores a %s typed as %s once, as %s', (kind, typed, stored) => {
    expect(issuerContactValueIn(kind, typed)).toEqual({ ok: true, value: stored });
    expect(issuerContactValueIn(kind, stored)).toEqual({ ok: true, value: stored });
  });

  it.each<[IssuerContactKind, unknown, string]>([
    ['email-domain', undefined, 'required'],
    ['email-domain', '  ', 'required'],
    ['email-domain', 7, 'type'],
    ['email-domain', 'info@certifier.example', 'format'],
    ['email-domain', 'localhost', 'format'],
    ['email-domain', '10.0.0.1', 'format'],
    ['email-domain', 'h\u0430lal.example', 'format'],
    ['email-domain', 'com.au', 'format'],
    ['email-domain', 'co.uk', 'format'],
    ['email-domain', 'Gmail.com', 'shared-domain'],
    ['email-domain', 'yahoo.com.au', 'shared-domain'],
    ['email-domain', 'live.com.au', 'shared-domain'],
    ['email-domain', 'hotmail.co.uk', 'shared-domain'],
    ['email-domain', 'outlook.de', 'shared-domain'],
    ['email-domain', 'bigpond.com', 'shared-domain'],
    ['phone', '12345', 'format'],
    ['phone', '1234567890123456', 'format'],
    ['phone', '+61 (0)7 5550 0000', 'format'],
    ['phone', '1300 HALAL', 'format'],
    ['web-page', 'http://certifier.example', 'format'],
    ['web-page', 'javascript:alert(1)', 'format'],
    ['web-page', 'https://user:pw@certifier.example', 'format'],
    ['web-page', 'https://certifier.example:8443', 'format'],
    ['web-page', 'https://127.0.0.1/', 'format'],
    ['web-page', 'https://localhost/', 'format'],
    ['web-page', 'https://certifier.example/\nx', 'invalid-character'],
    ['web-page', `https://certifier.example/${'a'.repeat(255)}`, 'too-long'],
    // Percent-encoding makes the stored form longer than the typed one.
    ['web-page', `https://certifier.example/${'\u00e9'.repeat(100)}`, 'too-long'],
  ])('refuses a %s of %j as %s', (kind, typed, code) => {
    expect(issuerContactValueIn(kind, typed)).toEqual({ ok: false, code });
  });

  it('knows three kinds', () => {
    expect(isIssuerContactKind('phone')).toBe(true);
    expect(isIssuerContactKind('fax')).toBe(false);
  });
});
