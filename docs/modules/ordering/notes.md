# ordering: implementation notes

Short notes on behaviour that the brief and the design do not hold. The approved scope is in `brief.md`,
the domain design in `docs/design/domain/ordering.md`.

## Checkout by the store's own hours (ADR-0064; seller panel upgrade PR 1.2, 2026-12-24)

- **Switch.** The setting `order-acceptance-store-hours` of the Market, off by default and on no page
  before PR 1.7. Ordering reads it as `AcceptanceRules.storeHoursEnabled`. Off: nothing here runs, no
  schedule is read, and checkout and the delivery options answer as before. Do not turn it on before
  every API and worker node runs PR 1.3: until then the deadlines after payment still follow the Market's
  business hours.
- **When it is judged.** Once, when the buyer places the order (`placeOrder`). A pause or a closing that
  begins before the payment arrives does not undo the order; payment confirmation reads no schedule.
- **What each method needs** (`domain/store-hours.ts`):

  | Method            | Rule                                                                                                                                                              |
  | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Instant, Same day | The store is open now.                                                                                                                                            |
  | Scheduled         | The window starts after the acceptance time in open minutes (plus the extra minutes of a busy store), and lies whole inside one stretch of the store's open time. |
  | Pickup            | The next opening is at most `pickupDaysAheadMax` local days ahead and, under Manual acceptance, an acceptance deadline exists.                                    |

- **A store without hours of its own** follows the Market's week and gets exactly the answers of today,
  except in the time its own special day, closed days or pause covers. A test compares both sides of the
  switch, with Manual and Automatic acceptance.
- **Busy** adds its minutes to the frozen preparation time of Instant, Same day and Pickup orders, up to
  2880, and closes nothing.
- **No guess.** A failed read or one `unreadable` schedule answers `ordering.check-unavailable` for the
  whole cart. A seller without an approved file takes no order (`ordering.delivery-method-unavailable`).
- **Delivery options.** `POST orders/delivery-quotes` gives each seller two more fields. `scheduledOpenTimes`
  lists the stretches a window may use (null: no limit); the site offers only windows inside them.
  `collectFrom` is an estimate of when a pickup can be collected (null: nothing to say). A closed Pickup
  has the reason `outside-business-hours`, like the fast methods.
- **Pickup days ahead.** `pickupDaysAheadMax` is at least 7, so that a Market week with one day keeps
  its pickup as today. Ordering's policy (`ConfigOrderingPolicy.pickupDaysAhead`) reads it from the
  Market file: when PR 1.7 moves the limits to the admin settings, it must change this read too.
- **One read.** The port `StoreSchedules` asks `SellersFacade.storeSchedulesOf` once for the whole cart.
- **Deploy order.** Any: the site reads a missing `scheduledOpenTimes` as no limit, and the switch is off.
- **Later.** The words a buyer reads about hours, `collectFrom` and a store that takes no order now are
  PR 1.6 (FE-20261224-checkout-store-hours-words). Choosing a pickup time is
  FE-20261224-pickup-time-choice.
