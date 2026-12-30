// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiFailure } from '../api/client.ts';
import { browserPush } from './browser-push.testing.ts';
import { confirmHere, deviceIdHere, forgetAtSignOut, turnOnHere } from './this-device.ts';
import { PUSH_DEVICES_PATH, PUSH_PATH, type PushDevice } from './types.ts';

const call = vi.mocked(callApi);
const KEY = 'AQID';
const NEW_KEY = 'BAUG';
const STORED = 'mp.seller.push.device';
const device = (id: string, current = false): PushDevice => ({
  id,
  device: 'chrome.android',
  createdAt: '2026-12-23T10:00:00Z',
  renewedAt: '2026-12-23T10:00:00Z',
  lastSentAt: null,
  current,
});

/** What the API answers; `registered` is the device a POST gives back. */
function api({
  publicKey = KEY,
  devices = [],
  registered = device('one', true),
  refusal,
}: {
  readonly publicKey?: string | null;
  readonly devices?: readonly PushDevice[];
  readonly registered?: PushDevice;
  readonly refusal?: ApiFailure;
} = {}) {
  call.mockImplementation((method) => {
    if (method === 'GET') {
      return Promise.resolve({ ok: true, status: 200, body: { publicKey, limit: 10, devices } });
    }
    if (method === 'POST' && refusal !== undefined) {
      return Promise.resolve({ ok: false, failure: refusal }) as never;
    }
    return Promise.resolve({ ok: true, status: 200, body: registered }) as never;
  });
}
const calls = () => call.mock.calls.map(([method, path]) => `${method} ${path}`);

let browser: ReturnType<typeof browserPush>;
beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  browser = browserPush();
});

describe('turnOnHere', () => {
  it('asks for permission first, subscribes with the key and tells the API only what it takes', async () => {
    api();
    expect(await turnOnHere(KEY, 'csrf')).toEqual({ kind: 'on', device: device('one', true) });
    expect(browser.order.slice(0, 3)).toEqual([
      'permission',
      'register /sw.js none',
      'subscribe AQID',
    ]);
    expect(call).toHaveBeenCalledExactlyOnceWith(
      'POST',
      PUSH_DEVICES_PATH,
      { endpoint: 'https://push.test/1', keys: { p256dh: 'p', auth: 'a' } },
      'csrf',
    );
    expect(deviceIdHere()).toBe('one');
    // The worker may be one of the member before: it is asked for again.
    await vi.waitFor(() => expect(browser.order.at(-1)).toBe('update'));
  });

  it('stops at a refused or closed question', async () => {
    browser.permission = 'denied';
    expect(await turnOnHere(KEY, 'csrf')).toEqual({ kind: 'problem', problem: 'denied' });
    browser.permission = 'default';
    expect(await turnOnHere(KEY, 'csrf')).toEqual({ kind: 'problem', problem: 'dismissed' });
    expect(browser.subscription).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it('leaves no subscription behind when the API refuses, and says why', async () => {
    for (const [refusal, problem] of [
      [{ status: 409, code: 'notifications.push-device-limit' }, 'limit'],
      [{ status: 503, code: 'notifications.push-unavailable' }, 'unavailable'],
      [{ status: 403, code: 'access.denied' }, 'denied-role'],
      [{ status: 401, code: 'session.invalid' }, 'signed-out'],
      [
        {
          status: 400,
          code: 'validation.failed',
          details: { fields: [{ path: 'endpoint', code: 'push-service-unknown' }] },
        },
        'browser',
      ],
    ] as const) {
      api({ refusal });
      expect(await turnOnHere(KEY, 'csrf')).toEqual({ kind: 'problem', problem });
      expect(browser.subscription).toBeNull();
      expect(deviceIdHere()).toBeNull();
    }
  });

  it('says so when the browser has no push service', async () => {
    api();
    browser.fails = true;
    expect(await turnOnHere(KEY, 'csrf')).toEqual({ kind: 'problem', problem: 'browser' });
    expect(call).not.toHaveBeenCalled();
  });
});

describe('confirmHere', () => {
  it('asks nothing of the API in a browser that is not on', async () => {
    await confirmHere('csrf');
    expect(call).not.toHaveBeenCalled();
  });

  it('confirms the device of this browser', async () => {
    browser.subscribed(KEY);
    window.localStorage.setItem(STORED, 'one');
    api({ devices: [device('two'), device('one')] });
    await confirmHere('csrf');
    expect(calls()).toEqual([`GET ${PUSH_PATH}`, `POST ${PUSH_DEVICES_PATH}`]);
    expect(browser.subscription).not.toBeNull();
  });

  it('asks for the worker again, and confirms the device also when that fails', async () => {
    browser.subscribed(KEY);
    window.localStorage.setItem(STORED, 'one');
    api({ devices: [device('one')] });
    browser.fails = true;
    await confirmHere('csrf');
    expect(browser.order).toEqual(['update']);
    expect(calls()).toEqual([`GET ${PUSH_PATH}`, `POST ${PUSH_DEVICES_PATH}`]);
  });

  it('does not wait for the worker', async () => {
    browser.subscribed(KEY);
    window.localStorage.setItem(STORED, 'one');
    api({ devices: [device('one')] });
    browser.hangs = true;
    await confirmHere('csrf');
    expect(calls()).toContain(`POST ${PUSH_DEVICES_PATH}`);
  });

  it('ends a subscription that was turned off elsewhere or is another member’s, and never turns it on again', async () => {
    browser.subscribed(KEY);
    window.localStorage.setItem(STORED, 'gone');
    api({ devices: [device('two', true)] });
    await confirmHere('csrf');
    expect(calls()).toEqual([`GET ${PUSH_PATH}`]);
    expect(browser.subscription).toBeNull();
    expect(deviceIdHere()).toBeNull();
  });

  it('keeps the subscription while the platform or the shop has them off, or the API is away', async () => {
    browser.subscribed(KEY);
    window.localStorage.setItem(STORED, 'one');
    api({ publicKey: null, devices: [] });
    await confirmHere('csrf');
    call.mockResolvedValue({ ok: false, failure: { status: 0, code: 'network' } });
    await confirmHere('csrf');
    expect(browser.subscription).not.toBeNull();
    expect(deviceIdHere()).toBe('one');
  });

  it('subscribes again after a change of the key, and takes the old device off', async () => {
    browser.subscribed(KEY);
    window.localStorage.setItem(STORED, 'one');
    api({ publicKey: NEW_KEY, devices: [device('one')], registered: device('new', true) });
    await confirmHere('csrf');
    expect(calls()).toEqual([
      `GET ${PUSH_PATH}`,
      `POST ${PUSH_DEVICES_PATH}`,
      `DELETE ${PUSH_DEVICES_PATH}/one`,
    ]);
    expect(browser.order).toContain('subscribe BAUG');
    expect(deviceIdHere()).toBe('new');
  });
});

describe('forgetAtSignOut', () => {
  it('ends the subscription', async () => {
    browser.subscribed(KEY);
    window.localStorage.setItem(STORED, 'one');
    await forgetAtSignOut();
    expect(browser.subscription).toBeNull();
    expect(deviceIdHere()).toBeNull();
  });

  it('never holds the sign-out up', async () => {
    vi.useFakeTimers();
    browser.subscribed(KEY).unsubscribe = () => new Promise(() => {});
    const done = forgetAtSignOut();
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(done).resolves.toBeUndefined();
    vi.useRealTimers();
  });
});
