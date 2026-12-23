import { MAX_ENDPOINT_LENGTH, parsePushSubscription, pushEndpointOf } from './push-device';

// Which push addresses the platform accepts (Hassan, SSRF): the browsers' known push services and
// nothing that only looks like one.

describe('pushEndpointOf', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:DEF_123',
    'https://fcm.googleapis.com/wp/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QGuQyavXutnMH',
    'https://wns2-par02p.notify.windows.com/w/?token=abc%2f',
  ])('accepts %s', (endpoint) => {
    expect(pushEndpointOf(endpoint)).toBe(endpoint);
  });

  it('normalises the host and the default port', () => {
    expect(pushEndpointOf('https://FCM.googleapis.com:443/x')).toBe('https://fcm.googleapis.com/x');
  });

  it.each([
    ['plain http', 'http://fcm.googleapis.com/x'],
    ['another port', 'https://fcm.googleapis.com:8443/x'],
    ['a user', 'https://user@fcm.googleapis.com/x'],
    ['a password', 'https://:pw@fcm.googleapis.com/x'],
    ['a fragment', 'https://fcm.googleapis.com/x#y'],
    ['a trailing dot', 'https://fcm.googleapis.com./x'],
    ['a sub-domain of FCM', 'https://evil.fcm.googleapis.com/x'],
    ['another Google service', 'https://storage.googleapis.com/x'],
    ['a look-alike suffix', 'https://evilpush.apple.com/x'],
    ['the bare suffix', 'https://push.apple.com/x'],
    ['the service as a prefix', 'https://fcm.googleapis.com.evil.example/x'],
    ['the service in the path', 'https://evil.example/fcm.googleapis.com'],
    ['the service as the user', 'https://fcm.googleapis.com@evil.example/x'],
    ['a backslash trick', 'https://evil.example\\@fcm.googleapis.com/x'],
    ['the metadata address', 'https://169.254.169.254/latest/meta-data'],
    ['a loopback name', 'https://localhost/x'],
    ['an IPv6 address', 'https://[::1]/x'],
    ['another scheme', 'file:///etc/passwd'],
    ['no URL', 'fcm.googleapis.com/x'],
    ['nothing', ''],
    ['a number', 7],
    ['an object', { href: 'https://fcm.googleapis.com/x' }],
    ['one too long', `https://fcm.googleapis.com/${'x'.repeat(MAX_ENDPOINT_LENGTH)}`],
  ])('refuses %s', (_name, endpoint) => {
    expect(pushEndpointOf(endpoint)).toBeNull();
  });
});

describe('parsePushSubscription', () => {
  const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
  const p256dh = `B${'a'.repeat(86)}`;
  const auth = 'b'.repeat(22);

  it('takes the address and the two keys', () => {
    expect(parsePushSubscription({ endpoint, keys: { p256dh, auth } })).toEqual({
      ok: true,
      value: { endpoint, p256dh, auth },
    });
  });

  it('names every wrong field and repeats no value', () => {
    expect(
      parsePushSubscription({
        endpoint: 'https://evil.example/x',
        keys: { p256dh: `A${'a'.repeat(86)}`, auth: `${auth}=` },
      }),
    ).toEqual({
      ok: false,
      fields: [
        { path: 'endpoint', code: 'push-service-unknown' },
        { path: 'keys.p256dh', code: 'invalid' },
        { path: 'keys.auth', code: 'invalid' },
      ],
    });
  });

  it.each([[undefined], [null], ['text'], [[]]])('refuses keys of %p', (keys) => {
    const parsed = parsePushSubscription({ endpoint, keys });
    expect(parsed.ok ? [] : parsed.fields.map((field) => field.path)).toEqual([
      'keys.p256dh',
      'keys.auth',
    ]);
  });
});
