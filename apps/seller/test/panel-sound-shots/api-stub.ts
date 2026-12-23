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

// A headless browser refuses the wake lock; only `counter-dim` shows what the page says then.
if (scenario !== 'counter-dim') {
  const lock = Object.assign(new EventTarget(), { release: () => Promise.resolve() });
  Object.defineProperty(navigator, 'wakeLock', { value: { request: () => Promise.resolve(lock) } });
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
  'counter-one': [1, 1],
  'counter-many': [3, 3],
  'counter-fulfilment': [2, 2],
  'counter-silenced': [1, 1],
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

/** What the Counter screen shows: one order close to its deadline, the others with more to pack. */
function counterOrders() {
  const { acceptance, waiting, now } = waitingOrders();
  const lines = [
    { productName: 'Lamb shoulder', variantLabel: '1 kg', quantity: 2 },
    { productName: 'Chicken breast fillet, free range', variantLabel: '500 g', quantity: 1 },
    { productName: 'Beef mince', variantLabel: null, quantity: 3 },
  ];
  const orders = Array.from({ length: waiting }, (_, index) => ({
    sellerOrderId: id(index + 1),
    reference: ['MP-7K3D-9QXA-1', 'MP-2M8R-4TWC-1', 'MP-9H5F-1LPV-2'][index],
    deliveryMethod: ['instant', 'pickup', 'same_day'][index],
    acceptBy: at(-[6, 24, 95][index]!),
    lines: lines.slice(0, [2, 1, 3][index]),
  }));
  return { acceptance, waiting, now, orders };
}

export function callApi(method: string, path: string) {
  if (path.endsWith('/orders/waiting')) {
    return Promise.resolve({ ok: true, status: 200, body: waitingOrders() });
  }
  if (path.endsWith('/orders/counter')) {
    if (scenario === 'counter-signed-out') {
      return Promise.resolve({ ok: false, failure: { status: 401, code: 'session.invalid' } });
    }
    if (scenario === 'counter-offline') {
      return Promise.resolve({ ok: false, failure: { status: 0, code: 'network' } });
    }
    return Promise.resolve({ ok: true, status: 200, body: counterOrders() });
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
