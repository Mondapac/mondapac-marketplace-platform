import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deliveryAreasFor } from '../src/checkout/actions.ts';
import type { DeliveryAreaAnswer } from '../src/storefront/types.ts';

const { checkDeliveryArea } = vi.hoisted(() => ({
  checkDeliveryArea: vi.fn<(postcode: string) => Promise<DeliveryAreaAnswer>>(),
}));
vi.mock('../src/storefront/source.ts', () => ({ checkDeliveryArea }));

let open = 0;
let most = 0;
beforeEach(() => {
  open = 0;
  most = 0;
  checkDeliveryArea.mockReset();
  checkDeliveryArea.mockImplementation(async (postcode) => {
    open += 1;
    most = Math.max(most, open);
    await Promise.resolve();
    open -= 1;
    return { kind: 'in', region: postcode };
  });
});

describe('the delivery area of an address book', () => {
  it('answers in order, reading each postcode once', async () => {
    const answers = await deliveryAreasFor(['4000', '4205', '4000', 7]);
    expect(answers).toEqual([
      { kind: 'in', region: '4000' },
      { kind: 'in', region: '4205' },
      { kind: 'in', region: '4000' },
      { kind: 'failed' },
    ]);
    expect(checkDeliveryArea).toHaveBeenCalledTimes(2);
  });

  it('reads at most 50 postcodes, five at a time', async () => {
    const answers = await deliveryAreasFor(Array.from({ length: 80 }, (_, i) => String(4000 + i)));
    expect(answers).toHaveLength(50);
    expect(checkDeliveryArea).toHaveBeenCalledTimes(50);
    expect(most).toBe(5);
  });

  it('answers nothing for something that is not a list', async () => {
    expect(await deliveryAreasFor('4000')).toEqual([]);
    expect(checkDeliveryArea).not.toHaveBeenCalled();
  });
});
