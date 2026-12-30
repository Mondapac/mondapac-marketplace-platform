---
title: Business activities
description: Decide what a grocer, a butcher or a baker may sell, and answer stores that want to change.
reviewed: 2026-12-30
sidebar:
  order: 10
covers:
  - admin:/catalog/business-activities
  - admin:/catalog/business-activities/[activityId]
  - admin:/catalog/business-activities/new
  - admin:/catalog/business-activities/requests
sources:
  - apps/admin/messages/en.json#business-activities
---

A store chooses its **business activity** when it signs up, for example Grocery or Butcher. The activity decides in which categories the store can sell. A butcher cannot suddenly sell phones.

- <i class="i-store"></i> **Where:** in the menu, under **Catalogue**, select **Business activities**.
- <i class="i-users"></i> **Who can use it:** admins who can see business activities. Changing them and answering requests need permissions.

![The list of business activities with their categories and the number of sellers](../../../../assets/admin/daily/activities.webp)

## Make or change an activity

1. Select **New activity**, or open one from the list.
2. Type the name.
3. Under **Categories**, tick what its stores may sell. A whole department includes all that is below it.
4. Look at **Reach**: how many categories and products that is. **Preview as seller** shows what a store sees.
5. Under **Review checklist**, write what a reviewer must check before a store with this activity is approved, for example "Food business registration seen". You can leave it empty.
6. Select **Create activity** or **Save**.

![The page of an activity: its names, its categories and its reach](../../../../assets/admin/daily/activity.webp)

When you take a category away, the stores keep their products and their offers stay on sale. They cannot add new offers there.

## End an activity

In the menu of the row, select **Deactivate…** and write a reason. New stores can no longer choose it. If stores have it as their main activity, choose which one they get instead. An activity can be deleted only when it is inactive and no store has it. Both ask for your two-step code.

## Answer a store that wants to change

Select **Requests** at the top of the list.

![Requests of stores to change their business activities](../../../../assets/admin/daily/activity-requests.webp)

1. Read what the store has now, what it asks for, and its note.
2. Open the menu of the row and select **Approve…** or **Turn down…**.
3. If you approve, type your two-step code. The store has the new activities at once and gets an email.
4. If you turn it down, write a reason. The store reads it and keeps what it had.

## Example

Kedron Family Butchers wants to add Grocery, because it now sells spices and rice. You open the store and see that all is in order. You approve the request. The same afternoon the store adds its first bag of rice.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "Deactivate the activity before you delete it." | Only an inactive activity can be deleted | Deactivate it first |
| "Sellers still carry this activity, so it cannot be deleted." | Stores depend on it | Move them to another activity when you deactivate it |
| "One of the requested activities is no longer active." | The activity ended after the request | Turn the request down, or make the activity active again first |
| "Someone changed this activity meanwhile." | A colleague was faster | Select **Reload**, then make your change again |
