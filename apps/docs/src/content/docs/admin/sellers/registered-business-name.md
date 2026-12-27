---
title: Business names from the register
description: Read whether a seller's business name came from the official register, and delete it when the register withdraws it.
reviewed: 2026-12-27
sources:
  - apps/admin/messages/en.json#sellers.register-name
  - apps/admin/src/sellers/register-name-card.tsx
  - apps/seller/src/setup/register-name-box.tsx
offByDefault:
  switch: Sellers see the registered name of their business number
  where: sellers.registerLookup.showRegisteredName in config/markets/AU.json. A Market file without this line has it off.
  before:
    - The market has a register lookup with a working access key
    - The conditions in docs/reviews/abr-abn-lookup-vendor-review.md are met
    - Every API and worker node runs the version that knows the feature
---

While a seller signs up, the page can show the business that the official register holds under the seller's business number. The seller answers "Is this your business?". After a yes, Mondapac fills in the business name.

- <i class="i-layout"></i> **Where:** open **Sellers**, select a seller and open **Business details**.
- <i class="i-users"></i> **Who can use it:** admins who may review seller applications. To delete a name you also need the right to approve sellers.

## Read where the name came from

Beside **Business name** you can see **Filled from the register**. It means that the seller confirmed the name of the register instead of typing one.

It does **not** mean that the seller controls the business. Anybody can type a public number and say yes. Do the same checks as for a typed name.

A seller who typed another name has no such mark. If the names differ, the register card says so under what differs.

## Delete a registered name

The register can tell Mondapac to delete data that it withdraws. Then:

1. If the seller is approved, ask them for their business name first and keep it with the case.
2. Open the seller and go to **Name from the register**. You see this part only while such a name is stored.
3. Select **Delete the registered name** and confirm. If the page knows the name, you type it first.
4. If an application was waiting, tell the seller to enter a name and send it again. Mondapac doesn't email them about it.

What happens:

- The name is deleted from the seller's details and from every application that holds it, approved ones too. You can't undo this.
- An application that waits for a decision goes back to the seller. The seller enters a name and sends it again.
- A name that the seller typed stays.
- The activity record says that a name was deleted and by whom, never which name.

After that, the application shows "Deleted, because the register withdrew it". A seller who is already approved has no business name until they can send a new one. That part is not built yet.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "A decision on this application is being settled." | Somebody just approved or rejected it | Wait a minute and try again |
| "The seller changed their details meanwhile." | The seller saved something while you confirmed | Try again |
| "No name from the register is stored for this seller any more." | Another admin deleted it, or the seller typed another name | Nothing to do |
