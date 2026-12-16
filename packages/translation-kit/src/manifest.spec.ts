import { fingerprintOf } from './fingerprint';
import { areaOf, buildManifest, flattenMessages, isBuyerIdentityMailKey } from './manifest';

describe('fingerprintOf', () => {
  it('is the first 12 hex digits of the SHA-256 of the UTF-8 text', () => {
    expect(fingerprintOf('mondapac')).toBe('5691a2fd954d');
    expect(fingerprintOf('')).toHaveLength(12);
  });
});

describe('flattenMessages', () => {
  it('joins nested names with dots', () => {
    expect([...flattenMessages({ a: { b: 'x', c: { d: 'y' } }, e: 'z' })]).toEqual([
      ['a.b', 'x'],
      ['a.c.d', 'y'],
      ['e', 'z'],
    ]);
  });
  it('refuses a leaf that is not a text', () => {
    expect(() => flattenMessages({ a: 1 })).toThrow('a is not a text');
    expect(() => flattenMessages({ a: ['x'] })).toThrow();
  });
});

describe('isBuyerIdentityMailKey', () => {
  it.each([
    ['identity.mail.confirm-email.customer.subject', true],
    ['identity.mail.common.footer', true],
    ['identity.mail.common.account-line.customer', true],
    ['identity.mail.common.account-line.seller', false],
    ['identity.mail.common.account-line.admin', false],
    ['identity.mail.common.account-line.agent', false],
    ['identity.mail.invitation.agent.body', false],
    ['identity.mail.confirm-email.seller.body', false],
    ['store.name', false],
  ])('%s -> %s', (key, expected) => {
    expect(isBuyerIdentityMailKey(key)).toBe(expected);
  });
});

describe('buildManifest', () => {
  const sources = {
    site: { store: { name: 'mondapac' }, a: 'Hi' },
    identityMail: {
      'identity.mail.x.customer.subject': 'S',
      'identity.mail.x.seller.subject': 'T',
    },
    notifications: new Map([['notifications.order-ready.body', 'B']]),
    release: 100,
  };

  it('lists site, buyer identity mail and notification keys, sorted, with fingerprints', () => {
    const manifest = buildManifest(sources);
    expect(manifest.keys.map((k) => [k.key, k.kind])).toEqual([
      ['a', 'site'],
      ['identity.mail.x.customer.subject', 'email'],
      ['notifications.order-ready.body', 'email'],
      ['store.name', 'site'],
    ]);
    expect(manifest.keys[3]?.fingerprint).toBe('5691a2fd954d');
    expect(manifest.release).toBe(100);
  });

  it('has a hash that follows the content, not the release', () => {
    const a = buildManifest(sources);
    expect(buildManifest({ ...sources, release: 200 }).hash).toBe(a.hash);
    expect(buildManifest({ ...sources, site: { a: 'Hello' } }).hash).not.toBe(a.hash);
  });

  it('refuses a key that is not allowed or appears twice', () => {
    expect(() => buildManifest({ ...sources, site: { 'bad key': 'x' } })).toThrow('not allowed');
    expect(() =>
      buildManifest({ ...sources, site: { 'identity.mail.x.customer.subject': 'x' } }),
    ).toThrow('twice');
  });
});

describe('areaOf', () => {
  it('groups mail keys and takes the first segment of a site key', () => {
    expect(areaOf('account.title')).toBe('account');
    expect(areaOf('identity.mail.common.footer')).toBe('emails');
    expect(areaOf('notifications.order-ready.body')).toBe('emails');
    expect(areaOf('plain')).toBe('plain');
  });
});
