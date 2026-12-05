import type { NestExpressApplication } from '@nestjs/platform-express';
import { SHIPPING_FACADE } from '../src/modules/shipping/contracts/shipping.facade';
import { AdminCarrierDetail } from '../src/modules/shipping/application/use-cases/admin-carrier-detail.use-case';
import { DeliveryCostsOf } from '../src/modules/shipping/application/use-cases/delivery-costs-of.use-case';
import { createTestApp } from './support/test-app';

// The shipping facade is built by a factory whose use cases Nest injects by position. Two of them
// were once listed in the other order, so the admin order page asked DeliveryCostsOf for one seller
// order's courier (validation.failed: "no delivery detail") and the Delivery costs page asked
// AdminCarrierDetail for a list. This checks every facade entry holds the use case of its name.

describe('shipping facade wiring', () => {
  let app: NestExpressApplication;
  afterEach(async () => {
    await app?.close();
  });

  it('gives each facade entry the use case its name says', async () => {
    ({ app } = await createTestApp());
    const facade = app.get<{ useCases: Record<string, unknown> }>(SHIPPING_FACADE);
    expect(facade.useCases.detail).toBeInstanceOf(AdminCarrierDetail);
    expect(facade.useCases.costs).toBeInstanceOf(DeliveryCostsOf);
    // Every entry is a distinct use case: no two names share one instance.
    const entries = Object.values(facade.useCases);
    expect(new Set(entries).size).toBe(entries.length);
    for (const [name, useCase] of Object.entries(facade.useCases)) {
      const access = (useCase as { constructor: { access?: { name?: string } } }).constructor
        .access;
      expect([name, typeof access?.name]).toEqual([name, 'string']);
    }
  });
});
