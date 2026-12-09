import { parseChangeInstruction } from './change-set';
import {
  instructionJson,
  parseSellerToolCall,
  sellerToolDeclarations,
  SELLER_TOOL_DECLARATIONS,
  SELLER_TOOL_TEXT_MAX,
} from './seller-tools';

const ID = '0190a000-0000-7000-8000-0000000000f1';

describe('the seller tool calls', () => {
  it('offers two READ tools only', () => {
    expect(SELLER_TOOL_DECLARATIONS.map((tool) => tool.name)).toEqual([
      'list_my_offers',
      'get_offer',
    ]);
  });

  it('parses the calls it knows and refuses anything else', () => {
    expect(parseSellerToolCall('list_my_offers', {})).toEqual({
      tool: 'list_my_offers',
      text: null,
      status: null,
    });
    expect(parseSellerToolCall('list_my_offers', { text: ' lamb ', status: 'draft' })).toEqual({
      tool: 'list_my_offers',
      text: 'lamb',
      status: 'draft',
    });
    expect(parseSellerToolCall('get_offer', { offer_id: ID })).toEqual({
      tool: 'get_offer',
      offerId: ID,
    });
    for (const [name, input] of [
      ['list_my_offers', { status: 'deleted' }],
      ['list_my_offers', { text: 7 }],
      ['list_my_offers', { text: 'x'.repeat(SELLER_TOOL_TEXT_MAX + 1) }],
      ['list_my_offers', { text: 'a\u0000b' }],
      ['get_offer', { offer_id: 'nope' }],
      ['get_offer', {}],
      ['search_products', { text: 'lamb' }],
      ['set_price', { price: 1 }],
    ] as const) {
      expect(parseSellerToolCall(name, input)).toBeNull();
    }
  });
});

describe('the bulk edit tool (phase 2)', () => {
  const raise = {
    field: 'price',
    transform: {
      op: 'multiply',
      factor: '1.05',
      amount: null,
      round: { step: 5, mode: 'nearest' },
    },
  };

  it('is declared only when offered', () => {
    expect(sellerToolDeclarations(false).map((tool) => tool.name)).toEqual([
      'list_my_offers',
      'get_offer',
    ]);
    expect(sellerToolDeclarations(true).map((tool) => tool.name)).toEqual([
      'list_my_offers',
      'get_offer',
      'propose_offer_changes',
    ]);
  });

  it('parses a search, a status and the closed instruction', () => {
    expect(
      parseSellerToolCall('propose_offer_changes', {
        text: ' rice ',
        status: 'published',
        change: raise,
      }),
    ).toEqual({
      tool: 'propose_offer_changes',
      text: 'rice',
      status: 'published',
      change: {
        field: 'price',
        transform: { op: 'multiply', factor: 10500n, round: { step: 5, mode: 'nearest' } },
      },
    });
    expect(
      parseSellerToolCall('propose_offer_changes', {
        change: { field: 'stock', transform: { op: 'set', count: 0 } },
      }),
    ).toEqual({
      tool: 'propose_offer_changes',
      text: null,
      status: null,
      change: { field: 'stock', transform: { op: 'set', count: 0 } },
    });
  });

  it('refuses anything outside the closed shape', () => {
    for (const input of [
      {},
      { change: raise, seller_id: ID },
      { change: raise, offer_ids: [ID] },
      { change: raise, status: 'deleted' },
      { change: raise, text: 'a\u0000b' },
      // The model can never confirm a large change: only the seller's Continue in the panel.
      { change: raise, confirm_large: true },
      { change: { ...raise, transform: { ...raise.transform, factor: 1.05 } } },
      { change: { ...raise, transform: { ...raise.transform, factor: '3' } } },
      { change: { field: 'price', transform: { op: 'match-lowest' } } },
      { change: { field: 'special', transform: { op: 'set', count: 1 } } },
    ]) {
      expect(parseSellerToolCall('propose_offer_changes', input)).toBeNull();
    }
  });
});

describe('the instruction as JSON (the confirmation card)', () => {
  it('reads back as the same instruction', () => {
    for (const change of [
      { field: 'price', transform: { op: 'multiply', factor: '1.05', amount: null, round: null } },
      {
        field: 'price',
        transform: {
          op: 'multiply',
          factor: '0.9',
          amount: null,
          round: { step: 10, mode: 'down' },
        },
      },
      { field: 'price', transform: { op: 'multiply', factor: '2', amount: null, round: null } },
      { field: 'price', transform: { op: 'add', factor: null, amount: -50, round: null } },
      { field: 'price', transform: { op: 'set', factor: null, amount: 999, round: null } },
      { field: 'stock', transform: { op: 'set', count: 0 } },
      { field: 'stock', transform: { op: 'add', count: -3 } },
    ]) {
      const parsed = parseChangeInstruction(change);
      if (!parsed.ok) throw new Error('fixture');
      expect(instructionJson(parsed.value)).toEqual(change);
    }
  });
});
