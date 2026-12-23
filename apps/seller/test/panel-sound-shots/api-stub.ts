// The panel's API client, answered by the scenario in the address (`?s=`) and, for the hidden-tab
// check, by the moment a new order arrives (`?order=` seconds after the page opened).
const query = new URLSearchParams(window.location.search);
const scenario = query.get('s') ?? 'ok';
const orderAt = Number(query.get('order') ?? Number.POSITIVE_INFINITY) * 1000;
const opened = Date.now();
const log: { polls: number[]; rings: number[] } = { polls: [], rings: [] };
Object.assign(window, { soundLog: log });
window.AudioContext = class extends AudioContext {
  override createBufferSource() {
    log.rings.push(Math.round((Date.now() - opened) / 1000));
    return super.createBufferSource();
  }
};
if (scenario.endsWith('blocked')) {
  // As before the first click: the browser leaves the context suspended.
  Object.defineProperty(AudioContext.prototype, 'state', { get: () => 'suspended' });
  AudioContext.prototype.resume = () => new Promise(() => {});
}

const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const id = (n: number) => `0190a000-0000-7000-8000-00000000000${n}`;
const order = (n: number, minutes: number, read = false) => ({
  id: id(n),
  kind: 'seller.order-paid',
  params: { sellerOrderId: id(9), items: n },
  createdAt: at(minutes),
  read,
  customerShortName: 'Maryam R.',
});
const items = [order(3, 4), order(2, 30)];

/** What `GET ordering/seller/orders/waiting` answers in each scenario: orders waiting, repeating. */
const WAITING: Readonly<Record<string, readonly [number, number]>> = {
  'order-one': [1, 1],
  'order-silenced': [1, 1],
  'order-many': [3, 2],
  'order-closed': [2, 0],
  'order-blocked': [1, 1],
};
const paidAt = at(1);

function waitingOrders() {
  const arrived = Date.now() - opened >= orderAt;
  const [waiting, repeating] = arrived ? [1, 1] : (WAITING[scenario] ?? [0, 0]);
  return {
    acceptance: 'manual',
    waiting,
    repeating,
    nearestAcceptBy: waiting === 0 ? null : at(-24),
    remindFrom: repeating === 0 ? null : at(-14),
    newestPaidAt:
      waiting === 0 ? null : arrived ? new Date(opened + orderAt).toISOString() : paidAt,
    now: at(0),
  };
}

export function callApi(method: string, path: string) {
  if (path.endsWith('/orders/waiting')) {
    return Promise.resolve({ ok: true, status: 200, body: waitingOrders() });
  }
  if (path.endsWith('/unread-count')) {
    log.polls.push(Math.round((Date.now() - opened) / 1000));
    if (scenario === 'signed-out') {
      return Promise.resolve({ ok: false, failure: { status: 401, code: 'session.invalid' } });
    }
    if (scenario === 'offline') {
      return Promise.resolve({ ok: false, failure: { status: 0, code: 'network' } });
    }
    const arrived = Date.now() - opened >= orderAt;
    return Promise.resolve({
      ok: true,
      status: 200,
      body: { unread: arrived ? 3 : 2, newest: arrived ? order(4, 0) : items[0] },
    });
  }
  if (method === 'POST') return Promise.resolve({ ok: true, status: 200, body: { marked: 1 } });
  return Promise.resolve({ ok: true, status: 200, body: { items, next: null } });
}
