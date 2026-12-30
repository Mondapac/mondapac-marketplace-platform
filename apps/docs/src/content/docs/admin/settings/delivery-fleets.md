---
title: Delivery fleets
description: Choose how the platform picks a courier for an order, and turn a courier on or off.
reviewed: 2026-12-30
covers:
  - admin:/settings/fleets
sources:
  - apps/admin/messages/en.json#fleets
  - apps/admin/src/fleet-selection/**
---

A fleet is a courier company or Mondapac's own drivers. The platform picks the fleet for each order. Sellers never choose it. Here you set the rule.

- <i class="i-package"></i> **Where:** open **Settings**, then **Delivery fleets** under **Delivery**.
- <i class="i-users"></i> **Who can use it:** to see it, the role needs `shipping.fleet-selection.view`. To change the rules, it needs `shipping.fleet-selection.manage`. To turn a courier on or off, it needs `settings.connections.manage` and a two-step code.

![The Delivery fleets with the couriers and the active model of each delivery method](../../../../assets/admin/rest/fleets.webp)

## Turn a courier on

1. Save its keys on [Connections](/admin/settings/connections/).
2. Under **Couriers**, turn its switch on and confirm with your two-step code.

**From then on, new orders can go to it. Its deliveries are real and cost money.** When you turn it off, no new order goes to it, and deliveries on the way go on. Keep its keys until the last one has arrived.

## Make a model

A model is a rule with a name.

| Kind | How it picks |
| --- | --- |
| **Cheapest** | The lowest price wins |
| **Weighted** | Price, arrival time and reliability each get a weight. The best score wins |
| **Fixed priority** | The first fleet on your list that can take the order wins. Others are not used |

1. Select **New model**, enter a name and choose the kind.
2. Fill in the weights or the order of the fleets.
3. Select **Save model**.

## Use a model

Under **Active model per delivery method**, choose a model for **Instant**, **Same day** and **Scheduled**. The window shows what changes. After you confirm, every new order of that method uses it. Without a model, the platform uses its own fixed order of couriers.

**Reliability** is a score from 0 to 100 that you set for each fleet. Only weighted models use it.

## Example

One courier is often late on Same day orders, but it is cheap. Omid makes the model "On time first": price 20, arrival time 50, reliability 30. He gives the late courier a lower reliability, and chooses the model for **Same day**. Instant orders stay on **Cheapest**.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "On, but it cannot take orders yet. Check its keys." | The keys are missing or were refused | Select **Open the keys** and test them |
| "Another model already has this name." | Each name is used once | Choose another name |
| "Someone else saved the fleet settings first" | Another admin was faster | Select **Show what changed** and save again |
