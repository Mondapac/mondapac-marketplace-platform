import { Logger } from '@nestjs/common';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import type { NormalisedIdentifier } from '../../domain/business-identifier';
import { compareWithRegister } from '../../domain/register-comparison';
import {
  ABR_LOOKUP_URL,
  ABR_MAX_BYTES,
  AbrRegisterLookup,
  readAbrAnswer,
  type AbrFetch,
} from './abr';

// The register adapter against written answers (sellers design 7.7, slice 4b). Nothing here
// reaches a network. The shape is the one the register serves (fields and the refused-key answer
// as published by others who call it); no answer was recorded with a key of ours yet. The numbers
// are the register's own published test cases, the names are invented.

const ABN = '34241177887';
const KEY = '0a1b2c3d-1111-2222-3333-0123456789ab';

/** The launch Market's key; no other Market has one. */
const keyOf = (marketId: string) => (marketId === 'AU' ? KEY : null);

const RECORD = {
  Abn: ABN,
  AbnStatus: 'Active',
  AbnStatusEffectiveFrom: '2015-04-15',
  Acn: '',
  AddressDate: '2019-02-05',
  AddressPostcode: '4000',
  AddressState: 'QLD',
  BusinessName: ['Example Foods'],
  EntityName: 'EXAMPLE TRADING PTY LTD',
  EntityTypeCode: 'PRV',
  EntityTypeName: 'Australian Private Company',
  Gst: '2015-07-01' as string | null,
  Message: '',
};
const EMPTY = {
  ...RECORD,
  Abn: '',
  AbnStatus: '',
  AbnStatusEffectiveFrom: '',
  AddressDate: null,
  AddressPostcode: '',
  AddressState: '',
  BusinessName: [],
  EntityName: '',
  EntityTypeCode: '',
  EntityTypeName: '',
  Gst: null,
};
const wrap = (record: unknown): string => `callback(${JSON.stringify(record)})`;

const request = (market = 'AU', identifier = ABN, scheme = 'abn') => ({
  market: testMarketContext(market, 'default'),
  scheme,
  identifier: identifier as NormalisedIdentifier,
});

function answering(body: string | (() => Response | Promise<Response>)) {
  const calls: { url: string; init: Parameters<AbrFetch>[1] }[] = [];
  const fetchImpl: AbrFetch = async (url, init) => {
    calls.push({ url, init });
    return typeof body === 'string' ? new Response(body) : body();
  };
  return { calls, adapter: new AbrRegisterLookup(keyOf, fetchImpl, 200) };
}

describe('AbrRegisterLookup', () => {
  let logged: unknown[];

  beforeEach(() => {
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...[line]: unknown[]) => {
        logged.push({ level, line });
      });
    }
  });
  afterEach(() => jest.restoreAllMocks());

  it('asks the one fixed https address, with the number and the key as the only variables', async () => {
    const { adapter, calls } = answering(wrap(RECORD));

    expect(await adapter.lookup(request())).toEqual({
      outcome: 'active',
      values: {
        businessName: 'EXAMPLE TRADING PTY LTD',
        registeredForIndirectTax: true,
        postcode: '4000',
        entityKind: 'organisation',
        indirectTaxRegisteredFrom: '2015-07-01',
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${ABR_LOOKUP_URL}?abn=${ABN}&callback=callback&guid=${KEY}`);
    expect(new URL(calls[0]!.url).origin).toBe('https://abr.business.gov.au');
    expect(calls[0]!.init).toMatchObject({ method: 'GET', redirect: 'error' });
    expect(logged).toEqual([]);
  });

  it('makes no call for a Market without a key, another scheme or a value that is not a number', async () => {
    const { adapter, calls } = answering(wrap(RECORD));

    for (const asked of [
      request('ZZ'),
      request('AU', ABN, 'zz-corp-no'),
      request('AU', `${ABN}&guid=x`),
      request('AU', '123'),
    ]) {
      expect(await adapter.lookup(asked)).toEqual({ outcome: 'unavailable' });
    }
    expect(calls).toEqual([]);
  });

  it('answers unavailable, once and without a retry, when the register fails', async () => {
    const cases: [string, () => Response | Promise<Response>][] = [
      ['http-status', () => new Response('down', { status: 503 })],
      ['http-status', () => new Response(wrap(RECORD), { status: 404 })],
      [
        'network',
        () => Promise.reject(new TypeError(`fetch failed ${ABR_LOOKUP_URL}?guid=${KEY}`)),
      ],
      ['too-large', () => new Response('x'.repeat(ABR_MAX_BYTES + 1))],
      ['malformed', () => new Response('<html>Scheduled maintenance</html>')],
      ['malformed', () => new Response(null)],
    ];
    for (const [failure, body] of cases) {
      logged = [];
      const { adapter, calls } = answering(body);
      expect(await adapter.lookup(request())).toEqual({ outcome: 'unavailable' });
      expect(calls).toHaveLength(1);
      expect(logged).toEqual([
        {
          level: 'warn',
          line: { msg: 'sellers.register-lookup.abr-unavailable', failure, marketId: 'AU' },
        },
      ]);
    }
  });

  it('gives up at the time limit, also while the body is still arriving', async () => {
    const waiting: AbrFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const slowBody: AbrFetch = (_url, init) =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('callback('));
              init.signal.addEventListener('abort', () => controller.error(new Error('aborted')));
            },
          }),
        ),
      );
    for (const fetchImpl of [waiting, slowBody]) {
      logged = [];
      const adapter = new AbrRegisterLookup(keyOf, fetchImpl, 20);
      expect(await adapter.lookup(request())).toEqual({ outcome: 'unavailable' });
      expect(logged).toMatchObject([{ line: { failure: 'timeout' } }]);
    }
  });

  it('follows no redirect and repeats no request, with the real client on a local server', async () => {
    const paths: string[] = [];
    const server: Server = createServer((req, res) => {
      paths.push(new URL(req.url!, 'http://local').pathname);
      if (req.url!.startsWith('/dropped')) req.socket.destroy();
      else res.writeHead(302, { location: '/elsewhere' }).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      for (const path of ['redirecting', 'dropped']) {
        const local: AbrFetch = (url, init) =>
          fetch(`http://127.0.0.1:${port}/${path}${new URL(url).search}`, init);
        const adapter = new AbrRegisterLookup(keyOf, local);
        expect(await adapter.lookup(request())).toEqual({ outcome: 'unavailable' });
      }
      expect(paths).toEqual(['/redirecting', '/dropped']);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('reports a refused key as an error an operator can act on', async () => {
    const { adapter } = answering(
      wrap({ ...EMPTY, Message: 'The GUID entered is not recognised as a Registered Party' }),
    );
    expect(await adapter.lookup(request())).toEqual({ outcome: 'unavailable' });
    expect(logged).toMatchObject([{ level: 'error', line: { failure: 'key-refused' } }]);
  });

  it('never puts the key, the number or a register value in a log or in a dump of itself', async () => {
    for (const body of [
      wrap({ ...RECORD, AbnStatus: 'Odd' }),
      wrap({ ...EMPTY, Message: `Something about ${ABN}` }),
      `callback({"EntityName":"EXAMPLE TRADING"`,
    ]) {
      await answering(body).adapter.lookup(request());
    }
    const failing = answering(() => Promise.reject(new Error(`${ABR_LOOKUP_URL}?guid=${KEY}`)));
    await failing.adapter.lookup(request());

    expect(logged).toHaveLength(4);
    const text = `${JSON.stringify(logged)}${inspect(failing.adapter, { depth: 9, showHidden: true })}`;
    for (const secret of [KEY, ABN, 'EXAMPLE', 'guid=']) expect(text).not.toContain(secret);
  });
});

describe('readAbrAnswer', () => {
  const read = (over: Record<string, unknown>) => readAbrAnswer(wrap({ ...RECORD, ...over }), ABN);
  const failure = (code: string) => ({ ok: false, failure: code });

  it('reads a cancelled number and a number the register does not hold', () => {
    expect(read({ AbnStatus: 'Cancelled' })).toEqual({
      ok: true,
      answer: { outcome: 'cancelled' },
    });
    expect(readAbrAnswer(wrap({ ...EMPTY, Message: 'No records found' }), ABN)).toEqual({
      ok: true,
      answer: { outcome: 'not-found' },
    });
  });

  it('says "not found" for no other text, and not beside a record: that result is sticky', () => {
    for (const Message of ['Search text is not a valid ABN or ACN', 'no records found', 'None']) {
      expect(readAbrAnswer(wrap({ ...EMPTY, Message }), ABN)).toEqual(failure('unknown-message'));
    }
    expect(read({ Message: 'No records found' })).toEqual(failure('malformed'));
    expect(readAbrAnswer(wrap({ Message: 'No records found' }), ABN)).toEqual(failure('malformed'));
  });

  it('writes a sole trader`s name the way people write it', () => {
    expect(read({ EntityName: 'EXAMPLE, SAM LEE', EntityTypeCode: 'IND' })).toMatchObject({
      answer: { values: { businessName: 'SAM LEE EXAMPLE', entityKind: 'individual' } },
    });
    // A comma in a company's name is part of the name.
    expect(read({ EntityName: 'EXAMPLE, SONS PTY LTD' })).toMatchObject({
      answer: { values: { businessName: 'EXAMPLE, SONS PTY LTD' } },
    });
  });

  it('says "not registered" when no registration stands', () => {
    for (const Gst of [null, '']) {
      expect(read({ Gst })).toMatchObject({
        answer: { values: { registeredForIndirectTax: false, indirectTaxRegisteredFrom: null } },
      });
    }
  });

  it('leaves what a suppressed record does not tell as unknown, so nothing is flagged for it', () => {
    const reading = readAbrAnswer(
      wrap({ ...EMPTY, Abn: ABN, AbnStatus: 'Active', Gst: '2015-07-01' }),
      ABN,
    );
    expect(reading).toMatchObject({
      answer: { values: { businessName: null, postcode: null, entityKind: null } },
    });
    // Without a date either, the register told nothing about the tax: not "not registered".
    expect(readAbrAnswer(wrap({ ...EMPTY, Abn: ABN, AbnStatus: 'Active' }), ABN)).toMatchObject({
      answer: { values: { registeredForIndirectTax: null } },
    });
    if (!reading.ok || reading.answer.outcome !== 'active') throw new Error('expected active');
    expect(
      compareWithRegister(
        reading.answer.values,
        { businessName: 'Any Name', postcode: '4000', registeredForIndirectTax: true },
        [],
      ),
    ).toEqual([]);
  });

  it('never takes an answer about another number, as for a replaced one', () => {
    expect(read({ Abn: '40348075953' })).toEqual(failure('other-identifier'));
    expect(read({ Abn: '40348075953', AbnStatus: 'Cancelled' })).toEqual(
      failure('other-identifier'),
    );
  });

  it('takes any other shape as a failure, never as a result about the seller', () => {
    expect(read({ Message: 'Too many requests' })).toEqual(failure('unknown-message'));
    expect(read({ AbnStatus: 'active' })).toEqual(failure('unknown-status'));
    expect(read({ AbnStatus: undefined })).toEqual(failure('unknown-status'));
    for (const over of [
      { Message: 5 },
      { Abn: undefined },
      { EntityName: ['x'] },
      { AddressPostcode: 4000 },
      { EntityTypeCode: {} },
      { Gst: 'yes' },
      { Gst: true },
      { Gst: '2015-99-99' },
      { Gst: '0001-01-01' },
      // A field the register stopped sending is a changed format, not an empty value.
      { EntityName: undefined },
      { EntityTypeCode: undefined },
      { AddressPostcode: undefined },
      { Gst: undefined },
    ]) {
      expect(read(over)).toEqual(failure('malformed'));
    }
    const json = JSON.stringify(RECORD);
    for (const text of [
      '',
      json,
      `callback(${json}`,
      `other(${json})`,
      'callback([])',
      'callback(null)',
      `callback(${json});alert(1)`,
      `callback(${json},${json})`,
    ]) {
      expect(readAbrAnswer(text, ABN)).toEqual(failure('malformed'));
    }
  });
});
