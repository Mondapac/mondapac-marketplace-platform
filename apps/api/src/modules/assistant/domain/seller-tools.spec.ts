import {
  parseSellerToolCall,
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
