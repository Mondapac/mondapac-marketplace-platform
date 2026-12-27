import { NO_DEADLINE_ATTEMPTS } from '../src/modules/ordering/application/payment-flow';
import { MAX_ATTEMPTS } from '../src/modules/payments/application/ports/stripe-event-inbox';

// ADR-0064 decision 7: ordering lets an order go whose store gives no acceptance deadline before
// payments stops trying its event; after that nobody would release the hold on the card.
describe('the tries of an order without an acceptance deadline', () => {
  it('end well before payments gives the event up', () => {
    expect(NO_DEADLINE_ATTEMPTS).toBeGreaterThan(1);
    expect(NO_DEADLINE_ATTEMPTS).toBeLessThan(MAX_ATTEMPTS / 2);
  });
});
