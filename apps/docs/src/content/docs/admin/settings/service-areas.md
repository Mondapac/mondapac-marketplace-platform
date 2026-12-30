---
title: Service areas
description: Add an area, open it for sellers and for delivery, change its postcodes, or archive it.
reviewed: 2026-12-30
covers:
  - admin:/settings/service-areas
  - admin:/settings/service-areas/new
  - admin:/settings/service-areas/[code]/edit
sources:
  - apps/admin/messages/en.json#serviceAreas
  - apps/admin/src/service-area-names/**
---

A service area is a group of postcodes, such as Greater Brisbane. Mondapac opens city by city, and each area has two switches: one for new sellers and one for delivery to buyers.

- <i class="i-map-pin"></i> **Where:** open **Settings**, then **Service areas** under **General**.
- <i class="i-users"></i> **Who can use it:** to see the areas, the role needs `sellers.seller.view`. To change their names, it needs `sellers.service-area.edit`. To add, archive and switch an area, it needs `sellers.service-area.manage` and a two-step code.

![The list of service areas with their postcodes, sellers and the two switches](../../../../assets/admin/rest/service-areas.webp)

## Add an area

1. Select **Add area**.
2. Enter the name and a code, such as `gold-coast`. **The code can never change.**
3. Choose the region, and enter the postcodes one by one or as a range, such as `4207-4230`.
4. Select **Check postcodes**. The page shows mistakes, overlaps with other areas, and the outline on a map.
5. Choose the delivery fleets that serve the area.
6. Save and enter your two-step code.

A new area starts with both switches off.

## Open an area

- **Seller sign-up:** sellers with a business address in the area can apply. People on the waiting list for the area each get one email, and their address is then deleted from the list.
- **Delivery:** buyers in the area can get delivery.

Each switch asks for your two-step code and works at once. When you turn delivery off, orders that are already placed do not change.

## Change the postcodes

Open **Edit area**. A postcode belongs to one area only. Sellers follow their postcode, so a change can move sellers to another area. The page lists them before you save and asks for a reason.

## Archive an area

**Archive…** turns both switches off and frees the postcodes for another area. The history stays, and the code stays taken.

## Below the list

**Waiting outside every area** counts people whose postcode no area has, and shows the postcodes they ask for most. It helps you to choose the next city.

## Example

Mondapac opens the Gold Coast. Omid adds the area with its postcodes in April and turns on **Seller sign-up** only. Shops apply for six weeks. When enough of them are ready in June, he turns on **Delivery**, and buyers there can order.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "4214: already in Greater Brisbane." | A postcode belongs to one area | Take it out of the other area first |
| "This change moves 3 sellers to another area. Give a reason" | Their postcode changes area | Read the list, write the reason and save |
| "Set up your authenticator app first" | You have no two-step code yet | Set it up in your profile |
| "Someone else changed this area." | Two admins worked on it | Reload the page |
