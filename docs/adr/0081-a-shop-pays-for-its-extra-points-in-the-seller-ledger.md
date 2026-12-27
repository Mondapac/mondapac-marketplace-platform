# ADR-0081: A Shop Pays for Its Extra Points in the Seller Ledger, After They Are Final

**Status:** Accepted, 2026-12-26 (owner decisions of that day; the tax adviser's answer "Tax 29"). This is
architecture, not tax advice.
**Relates to:** ADR-0007, ADR-0009, ADR-0065, ADR-0067, ADR-0073 decision 7.
**Text:** `docs/modules/loyalty/notes.md`, "Extra points a shop pays for".

## Context
- Marketing phase 6.8: a shop can give buyers extra points on its own goods, on top of the points Mondapac gives,
  and pays for them.
- The owner decided: 1 cent a point, a number an admin can change; taken from the payout of the same order when
  the points become final, after the refund window; nothing goes back to the shop for points that end unused.
- The tax adviser answered: GST goes on top of the charge, as with the commission. Still open: which document the
  shop gets, whether the charge changes the GST of the shop's own sale, and what holds for points never spent.
- `loyalty` counts points and moves no money (ADR-0065). The seller's money is in the ledger of
  `commission-payouts`, and only there.

## Decision
1. **`loyalty` owns what is given and what it costs.** A shop's terms and the price are append-only versions. The
   shop agrees to the price it sees when it saves, and keeps it until it saves again. An order takes the terms in
   force when it was placed, and keeps that price and the tax rate with its points. The rate is the one in force when the
   points are given, right after the payment; which day decides for the tax is one more question for the adviser. The
   most points a shop can give, at the highest price an admin can set, cost at most half of the goods before tax: the
   ledger would never accept a charge above the sale.
2. **`commission-payouts` owns the money.** One facade method, `recordSellerPoints`, writes the charge or a return
   with its tax. Four new kinds: `seller-points` and `seller-points-tax` (debits), `refund-seller-points` and
   `refund-seller-points-tax` (credits). The tax is a row of its own, as for the commission. The source of all four
   is the charge of `loyalty`, so a repeat writes nothing.
3. **The charge is written with the points, posted after it.** The unit that makes the points final also writes the
   charge in `loyalty.shop_charges`. After the unit it is posted to the seller ledger and marked; the job that
   settles points tries again every 15 minutes until it is. No event: the caller needs to know that the ledger
   took it, and a charge and its return must arrive in order.
4. **Amounts are cumulative.** What a shop has paid in all is always the price of the points that are final and were
   not taken back, rounded half up once. The database checks that at commit. The tax of a return is what is left of
   the tax, so a full return ends at exactly zero.
5. **It opens only behind a gate.** `ShopPointsGate` answers the tax rate, or null: closed. It is the one place the
   tax on the charge is read. Today it always answers null and no setting opens it. It is to take
   the rate from the dated rates of the `tax` module (ADR-0073 decision 1), never from a number in `loyalty`, and needs
   the topics `gifts-and-credit`, `own-registration` and a new one, `seller-points`. **Amends ADR-0073:**
   `seller-points` joins the list of decision 4.1 and is left out of "every topic" in decision 4.5, so that an optional
   feature never holds back real payments. The topic exists and is on hold: an admin can record the answers, and they
   open nothing until the slice that builds the document takes it off hold and reads it here. Points, `loyalty.enabled`, the
   tax confirmation and `loyalty.shopPoints.enabled` of the Market must be on as well.

## Alternatives
- **Charge when the order is paid, and give back on a refund.** Simple to explain, but the shop pays for points a buyer
  may never get, and most refunds need a second row.
- **Charge when a point is used.** Fair for unused points, but one reward mixes points of many shops, and the charge
  would come months later.
- **An event from `loyalty`.** Looser, but a dead event is lost money, and nobody sees it from the ledger's side.
- **One kind with the tax inside.** Fewer rows, but the tax could not be reported or invoiced apart.
- **A percentage or "double points".** Easy to advertise, but what the shop pays would then depend on the buyer's plan.

## Consequences
- A payout can run between the points and the posted charge. The charge is then taken from the next payout.
- Mondapac pays the difference when points are worth more to a buyer than the shop pays. The admin page shows both
  numbers side by side.
- Reports do not know the four kinds yet: a shop's net earnings and Mondapac's net revenue leave them out. That has to
  be built before the gate opens (FE-20261226-shop-points-in-reports).
- After the first charge nobody goes back to a version before this one: it would not count the kinds and pay the shop
  too much. The down of the migration refuses.
