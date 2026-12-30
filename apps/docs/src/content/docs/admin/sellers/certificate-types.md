---
title: Certificate types and issuers
description: Decide which certificates Mondapac accepts, who may issue them, and what a seller must send.
reviewed: 2026-12-30
sidebar:
  order: 3
covers:
  - admin:/certificates/issuers
  - admin:/certificates/issuers/[issuerId]
  - admin:/certificates/types
  - admin:/certificates/types/[typeId]
  - admin:/certificates/types/[typeId]/edit
  - admin:/certificates/types/[typeId]/policy
  - admin:/certificates/types/new
sources:
  - apps/admin/messages/en.json#certificates.types
  - apps/admin/messages/en.json#certificates.issuers
---

A **type** is a kind of certificate, such as Halal or Organic, with its rules. An **issuer** is the body that signs it. The type must be active before a seller can use it. A type that needs a certificate from an issuer also needs an active issuer.

- <i class="i-shield-check"></i> **Where:** in the menu, under **Inbox**, select **Certification**, then the tab **Types** or **Issuers**.
- <i class="i-users"></i> **Who can use it:** admins who can see certificate types and issuers. To change them, your role needs the permission for that.

To check a certificate a seller sent, see [Certification](/admin/inbox/certification/).

## Add an issuer

![The page of an issuer with its type, accreditation number, expert approval and contacts](../../../../assets/admin/daily/issuers.webp)

1. On the tab **Issuers**, select **New issuer**.
2. Choose the **Certificate type** and type the **Name** exactly as buyers should read it.
3. Select **Create issuer**. It starts as **Proposed**, and no seller can choose it yet.
4. Get the word of an expert that this issuer can be trusted.
5. Open the issuer, select **Activate**, and write who confirmed it and a reference to the document.
6. Under **Registered contacts**, select **Add contact**. Take the contact from the official website of the issuer, never from a seller.

:::caution[The name cannot be changed later]
An active issuer cannot be renamed. Check the spelling before you activate it.
:::

### When an issuer stops

| Step | What happens | Undo? |
| --- | --- | --- |
| **Close to new certificates** | No new certificates. The ones you have approved stay valid until they expire | Yes, with **Ask for reactivation** and a second admin |
| **Derecognise** | Its certificates stop counting at once. Offers with its badge cannot be bought, and each owner gets an email | No |

## Add a certificate type

![The list of certificate types with the status, the check method and the number of active issuers](../../../../assets/admin/daily/certificate-types.webp)

1. On the tab **Types**, select **New type**.
2. Type a **Code**, for example `fair-trade`, and choose the **Check method**. Neither can be changed later.
   - **Certificate from an issuer:** the seller uploads a document and a person reviews it.
   - **Seller's own declaration:** the seller only declares it. An admin still reviews it, unless **Approve without a person** is on.
3. Say who can apply, what the seller must send, how long a certificate can run, and what the reviewer has to check.
4. Write the **Name** and the **Description for customers**. Say what was checked, not that the product is good or allowed.
5. Under **Claim terms**, list the words people use for this claim, such as "fair trade". In a language that is not written in Latin letters, such as Persian or Chinese, the name itself also counts as a claim term, so changing it later needs a second admin.
6. Use **Preview as seller** to read it with a seller's eyes.
7. Select **Review**, then **Send for approval**.

Another admin approves a new type, unless **Settings**, **Approval rules** says otherwise. You find the type in the list as **Proposed** until then.

:::caution[Claim terms block texts]
As soon as the type is active, a text with one of these words can no longer be saved anywhere in the market. The panel counts the texts that use them before you send. Choose exact words, not common ones.
:::

## Change a type

Open the type and select **Change this type**. Before you save, the page lists every change and marks the ones that need a second admin: those that make a rule easier. Until that admin approves, the old rules stay in use. Certificates that are already approved keep the rules they were approved under.

**Deactivate** stops new certificates of the type. Badges that exist stay.

## Decide which proof a claim needs

Open a type and select **Claim basis policy**. A row says, for one category or one way of handling, what is needed:

- <i class="i-store"></i> **Seller certificate required:** the store itself must be certified, for example a butcher.
- <i class="i-package"></i> **Seller or manufacturer certificate:** the maker's certificate is enough for a product that stays sealed. This is not switched on in Australia yet, and it cannot be used in a row for a way of handling.
- <i class="i-ban"></i> **No badge allowed:** nobody can show this badge here.
- <i class="i-check"></i> **No certificate needed:** no certificate is asked for here.

Where no row fits, the **Default basis** counts.

## Example

Mondapac wants to accept a **Fair trade** certificate. Dana adds the type with the check method **Certificate from an issuer**, asks for the document and the expiry date, and writes the claim term "fair trade". The panel says "Once active, 3 published texts that use these terms can't be saved again until the terms are removed from them." She informs those stores and sends the type for approval. Sam approves it. Now it is **Active, no issuer**. Dana adds the first issuer and activates it, and sellers can apply.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| **Active, no issuer** | Sellers cannot send a certificate of this type yet | Activate an issuer for it |
| "A change or a reactivation of this type is waiting for approval." | Only one change can wait at a time | Ask a second admin to answer it, or withdraw it |
| "An issuer with this name already exists for this type." | It is in the list, maybe closed | Look for it in the list with the filter **All**, and ask for its reactivation if it is closed |
| "Enter only the issuer's own domain, such as example.org." | You typed a full email address or a public mail service | Type only the part after @, or add a phone number |
