---
title: Attribute sets
description: Put attributes together for one kind of product, and decide which ones a store must fill in.
reviewed: 2026-12-30
sidebar:
  order: 6
covers:
  - admin:/catalog/attribute-sets
  - admin:/catalog/attribute-sets/[code]
  - admin:/catalog/feature-sets
  - admin:/catalog/feature-sets/[code]
sources:
  - apps/admin/messages/en.json#attributes.feature-sets
  - apps/admin/messages/en.json#categories.links
---

An **attribute set** is the list of questions for one kind of product. Meat has "Cut" and "Storage", a scarf has "Colour" and "Fabric". You make a set once and link it to categories.

- <i class="i-layout"></i> **Where:** in the menu, under **Catalogue**, select **Attribute sets**.
- <i class="i-users"></i> **Who can use it:** admins who can see attributes. Changing a set needs a permission.

![The list of attribute sets with the number of groups, attributes and products](../../../../assets/admin/daily/attribute-sets.webp)

## Make a set

1. Select **Add attribute set** and type a **Name**.
2. Choose **Scratch** to begin with the basic fields only, or **A copy of another set**.
3. Select **Add attribute set**.
4. Open it and select **Edit attribute set**.
5. Add groups with **Add group**, and attributes with **Add attribute**. Drag them into the right order.
6. For each attribute choose **Required**, **Recommended** or **Optional**.
7. Select **Preview seller form** to see what a store will see. Nothing is saved by looking.
8. Select **Save changes**.

![The editor of an attribute set, with groups and the choice Required, Recommended or Optional](../../../../assets/admin/daily/attribute-set.webp)

The group **Core** is the same in every set and cannot be removed.

## Link it to a category

1. Open the category under **Categories**, tab **Attributes and filters**.
2. Select **Edit attribute links**.
3. Switch off **Inherit the parent's attribute set**, and choose your set.
4. Under **Filters**, add the attributes by which buyers can filter.
5. Select **Save changes**.

A category without a set of its own uses the one of its parent.

## What a change does to live products

They stay on sale. When a store next changes such a product, the form asks for the new details. When you change to a different set, values that are not in it are dropped at that moment. Ask only for what buyers need: every required field costs the stores time.

## Example

Buyers ask how hot the sauces are. You add the attribute "Heat" with the values Mild, Medium and Hot, put it in the set "Sauces" as **Recommended**, and add it as a filter to the category Sauces. Stores fill it in little by little. After a month you make it **Required**.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "Sellers will be asked for more" | You made something required | Go on if you want it. The products stay on sale |
| "Another attribute set has this code." | Codes are used once | Leave the code empty. It is made from the name |
| "Removing a Material attribute needs a request that a second administrator approves." | Certificates depend on it | Put it back, then ask for the change on the page of the attribute |
