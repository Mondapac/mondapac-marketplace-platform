---
title: Order alerts and admin alerts
description: Choose how new orders ring in shops, and which notifications ring for admins.
reviewed: 2026-12-30
covers:
  - admin:/settings/order-alerts
  - admin:/settings/admin-alerts
sources:
  - apps/admin/messages/en.json#order-alerts-settings
  - apps/admin/messages/en.json#admin-alerts-settings
  - apps/admin/src/alerts-settings/**
---

Two pages set the sounds of the platform. **Order alerts** is what shops hear when an order comes in. **Admin alerts** is what admins hear.

- <i class="i-bell"></i> **Where:** open **Settings**. **Order alerts** stands under **Orders**, and **Admin alerts** under **Team & access**.
- <i class="i-users"></i> **Who can use it:** to change them, the role needs `settings.order-alerts.manage` or `settings.admin-alerts.manage`.

![The Order alerts with the sound for every shop and the settings that shops cannot change](../../../../assets/admin/rest/order-alerts.webp)

## Order alerts

**Default for every shop** is for a shop that has not chosen its own: the sound, the volume, and whether it keeps ringing until the order is answered. A shop can change these.

**Set for all shops** cannot be changed by a shop:

- how often it rings in the first two minutes and after that
- how long the button **Silence** lasts
- whether it repeats outside business hours
- whether a shop may turn the sound off
- whether the **Counter screen** and **Phone notifications** can be used

Open panels take up a change within about 10 minutes. The moment of the reminder is set in [Order acceptance](/admin/settings/order-acceptance/).

**Phone notification delivery** shows how many notifications reached the phones of sellers. If many failed, tell the technical team.

## Admin alerts

Choose the notifications that are **urgent**. An urgent one rings on the device of every admin who may see it, and rings again, a minute apart, until they open their notifications or the **Number of rings** is reached. The others ring once, and only where somebody turned them on. An admin can turn the sound off on their own device.

Keep the urgent list short. When everything rings, nobody listens.

## Example

Shops say that they miss orders in a noisy kitchen. Omid sets the default volume to **Loud** and turns on **Keep ringing until answered**. A shop in a quiet office, which chose **Normal** itself, stays as it was.
