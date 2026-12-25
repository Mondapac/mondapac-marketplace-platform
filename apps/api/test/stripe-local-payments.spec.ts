import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
  ACCOUNT_EVENT_TYPES,
  PLATFORM_EVENT_TYPES,
} from '../src/modules/payments/application/ports/stripe-event-inbox';

// scripts/stripe-test/local-setup.mjs and forward-events.mjs: card payments tried by a person on a local
// stack. The scripts are plain ES modules, so each check runs in a Node process of its own. No network.
const ROOT = resolve(__dirname, '../../..');

function run(code: string): unknown {
  const answer = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  if (answer.status !== 0) throw new Error(answer.stderr);
  return JSON.parse(answer.stdout.trim().split('\n').at(-1) ?? '');
}

describe('the start check of card payments on a local stack', () => {
  it('needs both test-mode keys, names a missing one and refuses a live one without printing it', () => {
    const [none, half, both, live, livePublishable, quoted, sample] = run(`
      import { judgeKeys } from './scripts/stripe-test/local-setup.mjs';
      console.log(JSON.stringify([
        judgeKeys(undefined, ''),
        judgeKeys('sk_test_51abcdefgh', undefined),
        judgeKeys('rk_test_51abcdefgh', 'pk_test_51abcdefgh'),
        judgeKeys('sk_live_51abcdefgh', 'pk_test_51abcdefgh'),
        judgeKeys('sk_test_51abcdefgh', 'pk_live_51abcdefgh'),
        judgeKeys('"sk_test_51abcdefgh"', "'pk_test_51abcdefgh'"),
        judgeKeys('sk_test_replace_me', 'pk_test_replace_me'),
      ]));
    `) as { kind: string; missing?: string[]; why?: string }[];
    expect(none).toEqual({
      kind: 'off',
      missing: ['STRIPE_SECRET_KEY', 'STRIPE_TEST_PUBLISHABLE_KEY'],
    });
    expect(half).toEqual({ kind: 'off', missing: ['STRIPE_TEST_PUBLISHABLE_KEY'] });
    expect(both).toEqual({ kind: 'ready' });
    expect(quoted).toEqual({ kind: 'ready' });
    expect(sample).toEqual(none);
    for (const refused of [live, livePublishable]) {
      expect(refused?.kind).toBe('refused');
      expect(refused?.why).not.toContain('51abcdefgh');
    }
  });

  it("tells a network Stripe refuses from a wrong key and from Stripe's own fault", () => {
    const said = run(`
      import { judgeAnswer } from './scripts/stripe-test/local-setup.mjs';
      console.log(JSON.stringify([
        judgeAnswer({ status: 200, body: { livemode: false } }),
        judgeAnswer({ status: 200, body: { livemode: true } }),
        judgeAnswer({ status: 403, body: {} }),
        judgeAnswer({ status: 403, body: { error: { type: 'invalid_request_error' } } }),
        judgeAnswer({ status: 401, body: { error: { type: 'invalid_request_error' } } }),
        judgeAnswer(null),
      ]));
    `) as (string | null)[];
    expect(said[0]).toBeNull();
    expect(said[1]).toContain('test mode');
    expect(said[2]).toContain('does not serve the network');
    expect(said[3]).toContain('403 invalid_request_error');
    expect(said[4]).toContain('does not know the key');
    expect(said[5]).toContain('could not be reached');
  });
});

describe('the forwarder of Stripe test events', () => {
  it('asks for exactly the event types the API keeps', () => {
    const [platform, account] = run(`
      import { ACCOUNT_TYPES, PLATFORM_TYPES } from './scripts/stripe-test/forward-events.mjs';
      console.log(JSON.stringify([PLATFORM_TYPES, ACCOUNT_TYPES]));
    `) as string[][];
    expect([...(platform ?? [])].sort()).toEqual([...PLATFORM_EVENT_TYPES].sort());
    expect([...(account ?? [])].sort()).toEqual([...ACCOUNT_EVENT_TYPES].sort());
  });

  it('reads every page, oldest first, and stops at a live-mode event', () => {
    const [ids, paths, live] = run(`
      import { listEvents } from './scripts/stripe-test/forward-events.mjs';
      const type = 'payment_intent.canceled';
      const paths = [];
      const pages = [
        { has_more: true, data: [{ id: 'evt_3', type, livemode: false }, { id: 'evt_2', type, livemode: false }] },
        { has_more: false, data: [{ id: 'evt_1', type, livemode: false }] },
      ];
      const call = async (path) => { paths.push(path); return { status: 200, body: pages[paths.length - 1] }; };
      const ids = (await listEvents(call, [type], 7)).map((event) => event.id);
      const live = await listEvents(
        async () => ({ status: 200, body: { data: [{ id: 'evt_9', type, livemode: true }] } }), [type], 7,
      ).then(() => 'allowed', () => 'refused');
      console.log(JSON.stringify([ids, paths, live]));
    `) as [string[], string[], string];
    expect(ids).toEqual(['evt_1', 'evt_2', 'evt_3']);
    expect(paths[1]).toContain('starting_after=evt_2');
    expect(live).toBe('refused');
  });

  it("asks the database about this Market's own orders, disputes and transfers only", () => {
    const answer = run(`
      import { isOurs } from './scripts/stripe-test/forward-events.mjs';
      const id = '01a2ad7a-0743-78b8-9ee9-5b1804d06c4c';
      const asked = [];
      const db = { query: async (sql, values) => { asked.push(values); return { rowCount: 1 }; } };
      const none = { query: async () => ({ rowCount: 0 }) };
      const of = (type, object) => ({ type, data: { object } });
      const paid = of('payment_intent.canceled', { metadata: { order_id: id, market_id: 'AU' } });
      const out = [
        await isOurs(db, paid, 'AU'),
        await isOurs(none, paid, 'AU'),
        await isOurs(db, paid, 'XT'),
        await isOurs(db, of('payment_intent.canceled', { metadata: { order_id: 'x', market_id: 'AU' } }), 'AU'),
        await isOurs(db, of('payment_intent.canceled', {}), 'AU'),
        await isOurs(db, of('charge.dispute.created', { payment_intent: 'pi_1' }), 'AU'),
        await isOurs(db, of('charge.dispute.created', { payment_intent: null }), 'AU'),
        await isOurs(db, of('transfer.created', { metadata: { payout_id: id, market_id: 'AU' } }), 'AU'),
        await isOurs(db, of('customer.created', {}), 'AU'),
      ];
      console.log(JSON.stringify([out, asked]));
    `);
    const id = '01a2ad7a-0743-78b8-9ee9-5b1804d06c4c';
    expect(answer).toEqual([
      [true, false, false, false, false, true, false, true, false],
      [
        ['AU', id],
        ['AU', 'pi_1'],
        ['AU', id],
      ],
    ]);
  });

  it('sends an event once, and again only when the API did not take it', () => {
    const [first, second, delivered] = run(`
      import { forwardRound } from './scripts/stripe-test/forward-events.mjs';
      const events = [{ id: 'evt_1', type: 't' }, { id: 'evt_2', type: 't' }, { id: 'evt_other', type: 't' }];
      const delivered = [];
      let up = false;
      const round = {
        list: async () => events,
        ours: async (event) => event.id !== 'evt_other',
        deliver: async (event) => {
          delivered.push(event.id);
          if (event.id === 'evt_1' && !up) throw new Error('refused');
          return 200;
        },
        seen: new Set(),
        log: () => {},
      };
      const first = await forwardRound(round);
      up = true;
      const second = await forwardRound(round);
      console.log(JSON.stringify([first, second, delivered]));
    `) as [unknown, unknown, string[]];
    expect(first).toEqual({ sent: 1, refused: 1 });
    expect(second).toEqual({ sent: 1, refused: 0 });
    expect(delivered).toEqual(['evt_1', 'evt_2', 'evt_1']);
  });
});
