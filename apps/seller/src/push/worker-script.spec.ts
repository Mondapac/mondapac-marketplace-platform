import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import english from '../../messages/en.json';

const panel = vi.hoisted((): { messages: object | null } => ({ messages: {} }));
vi.mock('../i18n/panel-language.ts', () => ({
  memberPanelLanguage: () =>
    Promise.resolve(panel.messages === null ? null : { messages: panel.messages }),
}));

import { GET } from '../../app/sw.js/route.ts';

beforeEach(() => {
  panel.messages = english;
});

type Handler = (event: Record<string, unknown>) => void;

/** The worker as the route serves it, in a browser of its own. */
async function start(tabs: readonly { url: string; focus: () => void }[] = []) {
  const handlers = new Map<string, Handler>();
  const showNotification = vi.fn(() => Promise.resolve());
  const openWindow = vi.fn(() => Promise.resolve());
  const response = await GET();
  const script = await response.text();
  runInNewContext(script, {
    URL,
    self: {
      addEventListener: (type: string, handler: Handler) => handlers.set(type, handler),
      skipWaiting: vi.fn(),
      registration: { showNotification },
      clients: { matchAll: () => Promise.resolve(tabs), openWindow },
    },
  });
  const fire = async (type: string, event: Record<string, unknown>) => {
    let work: unknown;
    handlers.get(type)!({ ...event, waitUntil: (promise: unknown) => (work = promise) });
    await work;
  };
  const push = async (text: string | null) => {
    await fire('push', {
      data: text === null ? null : { json: () => JSON.parse(text) as unknown },
    });
    const [title, options] = showNotification.mock.calls.at(-1) as unknown as [
      string,
      { body: string; tag: string; renotify: boolean },
    ];
    return { title, ...options };
  };
  const click = () => fire('notificationclick', { notification: { close: vi.fn() } });
  return { response, script, handlers, push, click, openWindow, showNotification };
}

const message = (over: object) => JSON.stringify({ v: 1, kind: 'new-order', waiting: 1, ...over });

describe('the service worker of phone notifications', () => {
  it('says how many orders wait, in one notification that sounds again', async () => {
    const { push } = await start();
    expect(await push(message({}))).toMatchObject({
      title: 'New order',
      body: '1 order is waiting for your answer.',
      tag: 'orders',
      renotify: true,
    });
    expect((await push(message({ waiting: 3 }))).body).toBe(
      '3 orders are waiting for your answer.',
    );
    expect((await push(message({ waiting: 0 }))).body).toMatch(/^A new order arrived/);
    expect(await push(message({ kind: 'answer-soon', waiting: 2 }))).toMatchObject({
      title: 'Answer an order soon',
      body: 'The time to answer is running out. 2 orders are waiting.',
    });
  });

  it('speaks the language of the member who turned it on', async () => {
    const words = english.push.worker;
    panel.messages = {
      push: { worker: { ...words, 'new-order': { ...words['new-order'], title: 'سفارش تازه' } } },
    };
    const { push } = await start();
    expect((await push(message({}))).title).toBe('سفارش تازه');
  });

  it('is an error while the member is not known, so that the phone keeps the worker it has', async () => {
    panel.messages = null;
    const response = await GET();
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
  });

  it('always shows one, also for a message it does not know', async () => {
    const { push } = await start();
    for (const strange of [
      null,
      'not json',
      'null',
      message({ v: 2 }),
      message({ kind: 'refund' }),
      message({ kind: 'unknown' }),
      message({ kind: 'toString' }),
    ]) {
      expect(await push(strange)).toMatchObject({
        title: 'New order',
        body: 'Open Orders to see it.',
      });
    }
  });

  it('opens the orders, or the tab that already shows them, and leaves other tabs alone', async () => {
    const other = { url: 'https://seller.test/products/new', focus: vi.fn() };
    const orders = { url: 'https://seller.test/orders?view=new', focus: vi.fn() };
    const first = await start([other]);
    await first.click();
    expect(first.openWindow).toHaveBeenCalledWith('/orders');
    expect(other.focus).not.toHaveBeenCalled();
    const second = await start([other, orders]);
    await second.click();
    expect(orders.focus).toHaveBeenCalled();
    expect(second.openWindow).not.toHaveBeenCalled();
  });

  it('is a script that is asked for again each time, and never handles a request', async () => {
    const { response, handlers, script } = await start();
    expect(response.headers.get('content-type')).toMatch(/^text\/javascript/);
    expect(response.headers.get('cache-control')).toBe('private, no-cache');
    expect([...handlers.keys()].sort()).toEqual(['install', 'notificationclick', 'push']);
    expect(script).not.toMatch(/fetch|caches|importScripts/);
  });
});
