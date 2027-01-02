---
title: shipping
description: Delivery methods, delivery prices, couriers and the invoices of couriers.
reviewed: 2027-01-01
covers:
  - module:shipping
sources:
  - apps/api/src/modules/shipping/domain/fleet.ts
  - apps/api/src/modules/shipping/domain/fleet-selection.ts
  - apps/api/src/modules/shipping/domain/delivery-parcel.ts
  - apps/api/src/modules/shipping/domain/carrier-charge.ts
  - apps/api/src/modules/shipping/contracts/shipping.facade.ts
---

`shipping` answers: can this store deliver to this address, how, and for how much? After payment it books a courier and follows the ride. All couriers are **off** today. Pickup needs none of this.

## Main ideas

- <i class="i-map-pin"></i> **Method.** Pickup, instant, same day and so on. An admin switches each on for the Market, and can take one away from a store.
- <i class="i-store"></i> **Fleet.** One courier company, or Mondapac Drive. Every fleet is behind the same interface.
- <i class="i-sliders"></i> **Selection model.** How a fleet is chosen: the cheapest, by points for price, time and reliability, or in a fixed order.
- <i class="i-tag"></i> **Quote.** The price a buyer saw at checkout. It is kept, so the buyer pays what they saw, also when the courier charges more later.
- <i class="i-package"></i> **Parcel.** What the basket weighs, its size, the coldest temperature it needs and its dangerous goods, read from the products. It decides which couriers are asked and is sent with the quote and the booking. What a product does not state is taken from the Market's default.
- <i class="i-wallet"></i> **Courier charge.** What a courier says it charged for one booking: the ride, waiting time, a cancellation or money back. Each charge is kept once and never changed. A confirmed invoice replaces it in the reports.
- <i class="i-receipt"></i> **Courier invoice.** What the courier charges us, compared with the rides line by line.

## What talks to it

- The buyer site for [quotes, areas and address search](/api/reference/shipping/site/), and the admin panel for [settings, fleets and invoices](/api/reference/shipping/admin/).
- When the seller marks an order ready, the courier that holds the ride is told, if it takes such a message.
- Couriers call an endpoint of their own when something happens on the way. The message is signed, and the signature is checked over the exact bytes. Mondapac Drive also says when a delivery will be late and how it was handed over. Both are kept on the booking, and a delay never changes its progress. It sends each charge as it records it, and a job asks every 15 minutes for the charges whose message was lost.
- `ordering` books and cancels through the facade, hears the progress as events, and reads a delay with `deliveryDelays` when a buyer or a seller opens the order.

## Example

Checkout asks for a price from a store in Sunnybank to an address in Carindale. Two fleets can do it, and the model says "cheapest". The second fleet wins with $8.50. No margin is set, so the buyer pays that. At the time of booking that fleet refuses. The router books the first one for $9.20. The buyer still paid $8.50, and the difference is written down as a cost of Mondapac.

## When you change it

- A new courier is a new adapter and a new code in `fleet.ts`. No rule in the core may name a courier.
- A booking can succeed while the answer is lost. Before you ask again, look whether the first one is there.
- An address goes to a courier only when it is needed for a ride, and never into a log.
- Before the first courier goes on, do the open points of `docs/future-enhancements`, area shipping.

## If something goes wrong

| You see | Look at |
| --- | --- |
| No delivery method at checkout | The method is off, the address is outside the area, or the store has none |
| A fleet is never chosen | It is off, has no key under **Settings › Connections**, or the model leaves it out |
| The ride does not move | The courier's messages. A job also asks for the state every few minutes |
