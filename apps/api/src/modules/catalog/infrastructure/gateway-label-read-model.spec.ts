import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { AiGateway } from '../../../platform/ai/ai-gateway';
import { GatewayLabelReadModel } from './gateway-label-read-model';

// The label reader's gateway adapter (DA2 part 5): one `media` block of a JPEG (one page) and the
// question in the only user message, no tools, the seller from the caller; a failure or an answer
// that is not text alone is never used.

const SELLER = '01990000-0000-7000-8000-0000000000b1' as Id<'Seller'>;
const context = {} as CallContext;
const REQUEST = { system: 'S', photoBase64: 'QUJD', question: 'Q', maxOutputTokens: 100 };

function fake(run: unknown, status: unknown = { on: true }) {
  const calls: unknown[][] = [];
  const gateway = {
    status: (...args: unknown[]) => {
      calls.push(['status', ...args]);
      return Promise.resolve(status);
    },
    run: (...args: unknown[]) => {
      calls.push(['run', ...args]);
      return Promise.resolve(run);
    },
  } as unknown as AiGateway;
  return { model: new GatewayLabelReadModel(gateway), calls };
}

describe('GatewayLabelReadModel', () => {
  it('sends the photo as one media block before the question, as catalog.label-read', async () => {
    const { model, calls } = fake({
      ok: true,
      turn: { stop: 'end', blocks: [{ type: 'text', text: '{}' }] },
      costMicroUsd: 1,
    });
    expect(await model.read(context, SELLER, REQUEST, 5000)).toEqual({ ok: true, text: '{}' });
    expect(calls).toEqual([
      [
        'run',
        'catalog.label-read',
        context,
        {
          system: 'S',
          messages: [
            {
              role: 'user',
              blocks: [
                { type: 'media', mediaType: 'image/jpeg', data: 'QUJD', pages: 1 },
                { type: 'text', text: 'Q' },
              ],
            },
          ],
          tools: [],
          maxOutputTokens: 100,
        },
        { sellerId: SELLER, timeoutMs: 5000 },
      ],
    ]);
  });

  it.each([
    [{ ok: false, reason: 'off', costMicroUsd: 0 }, 'not-configured'],
    [{ ok: false, reason: 'over-budget', costMicroUsd: 0 }, 'over-budget'],
    [{ ok: false, reason: 'timeout', costMicroUsd: 0 }, 'timeout'],
    [{ ok: false, reason: 'rejected-output', costMicroUsd: 0 }, 'unavailable'],
    [
      { ok: true, turn: { stop: 'max-tokens', blocks: [{ type: 'text', text: '{' }] } },
      'incomplete',
    ],
    [{ ok: true, turn: { stop: 'end', blocks: [{ type: 'tool-call' }] } }, 'incomplete'],
    [{ ok: true, turn: { stop: 'end', blocks: [{ type: 'text', text: '  ' }] } }, 'incomplete'],
  ])('never uses %j', async (run, failure) => {
    expect(await fake(run).model.read(context, SELLER, REQUEST, 5000)).toEqual({
      ok: false,
      failure,
    });
  });

  it('answers the gateway status for the seller', async () => {
    expect(await fake(null, { on: true }).model.availability(context, SELLER)).toBe('on');
    expect(
      await fake(null, { on: false, reason: 'over-budget' }).model.availability(context, SELLER),
    ).toBe('over-budget');
    const { model, calls } = fake(null, { on: false, reason: 'kill-switch' });
    expect(await model.availability(context, SELLER)).toBe('off');
    expect(calls).toEqual([['status', 'catalog.label-read', context, { sellerId: SELLER }]]);
  });
});
