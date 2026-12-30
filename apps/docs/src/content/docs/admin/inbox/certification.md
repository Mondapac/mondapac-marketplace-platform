---
title: Certification
description: Check a seller's certificate, decide on it, and answer requests for a new issuer.
reviewed: 2026-12-30
sidebar:
  order: 3
covers:
  - admin:/certificates
  - admin:/certificates/[certificateId]
  - admin:/certificates/issuer-requests
  - admin:/certificates/issuer-requests/[issuerRequestId]
sources:
  - apps/admin/messages/en.json#certificates.queue
  - apps/admin/messages/en.json#certificates.review
  - apps/admin/messages/en.json#certificates.requests
---

A buyer trusts a badge such as **Halal** because a person at Mondapac read the certificate behind it. This page is where that happens. A seller cannot show a badge before you approve the certificate.

- <i class="i-shield-check"></i> **Where:** in the menu, under **Inbox**, select **Certification**. The page has four tabs: **Review queue**, **Issuers**, **Issuer requests** and **Types**. **Issuers** and **Types** are explained in [Certificate types and issuers](/admin/sellers/certificate-types/).
- <i class="i-users"></i> **Who can use it:** admins who can see certificates. The role **Certification reviewer** can read a certificate and record the checks, but it cannot decide. To approve, request changes or decline, your role needs the permission to approve certificates. To revoke one, it needs a second permission. A Platform Administrator has both, and can give them to a role of your own.

![The review queue of certificates: the store, the certificate type, the issuer, the kind New, Resubmitted or Renewal, and when it was sent](../../../../assets/admin/daily/certificates.webp)

## Check a certificate

Renewals stand first, because the badge of that store ends when the old certificate ends. Then come the oldest.

1. Select a line to open the certificate.
2. Under **Documents**, open every file. Each download is recorded.
3. Compare the file with **Submitted values**: the issuer, the certificate number, the issue date and the expiry date.
4. Compare the name on the certificate with **From the seller's application**.
5. Under **Location and scope as read**, write both as they stand on the certificate, and select **Save location and scope**.
6. If the certificate has to be confirmed with the issuer, contact the issuer yourself and fill in **Issuer confirmation**. Use only a contact from the list. Never use a phone number or an email address the seller gave you.
7. Under **Checks**, record a result for each check: **Done**, **Problem** or **Not applicable**.

![A certificate under review: the submitted values, the documents and the names from the application](../../../../assets/admin/daily/certificate.webp)

![The checks of the same certificate, each with Done, Problem and Not applicable](../../../../assets/admin/daily/certificate-checks.webp)

**Possible duplicates** tells you when another store sent the same number or the same file. It is a hint and does not stop you, but find out why before you approve.

## Decide

| Button | When | What happens |
| --- | --- | --- |
| **Approve** | Every required check is done without a problem, and the certificate has not expired. For a certificate from an issuer, the location and scope are also recorded, and the issuer takes new certificates | The seller gets an email and can add the badge to its offers. Offers that waited for this certificate are checked again. A renewal takes the place of the old certificate |
| **Request changes** | Something can be corrected: a page is missing, a date is wrong | The seller is told what to correct and can send it again |
| **Decline** | The certificate cannot be accepted | The seller gets an email and cannot send this certificate again, only a different one |

For **Request changes** and **Decline** you choose a prepared reason. You can add a note. The seller reads both, so do not copy personal details from the document into it, and never say that another store sent the same number or file.

## Take back an approved certificate

Open the approved certificate and select **Revoke certificate**, for example because the issuer withdrew it. Choose a reason and confirm. The list shows only certificates that wait, so open an approved one by its link.

:::caution[This stops sales at once]
Offers with this badge cannot be bought until the store has a valid certificate again, or takes the badge off the offer. A renewal that waits for review is withdrawn too. The seller gets an email. You cannot undo it.
:::

## Answer a request for an issuer

A seller who does not find the issuer of the certificate in the list can ask for it.

1. Open the tab **Issuer requests** and select a request.
2. Read the name the seller wrote and open the files.
3. If the issuer is real and accepted, first add it under **Issuers** and activate it.
4. Under **Answer**, choose **Issuer added** and pick the issuer, or choose **Not accepted** and a prepared reason.
5. Select **Send answer**. The seller gets an email.

## Example

Kedron Family Butchers sends a renewal. The file shows the right number, but the name is "Kedron Meats Pty Ltd" and the application says "Kedron Family Butchers Pty Ltd". You record **Problem** for "The holder name matches the seller's business", select **Request changes**, and choose the reason "The name on the certificate does not match the business." The old certificate stays valid until it expires, so the store keeps selling while it corrects this.

## If something goes wrong

| You see | Why | What to do |
| --- | --- | --- |
| "Record … required checks first." | A required check has no result | Go through **Checks** |
| "This issuer isn't taking new certificates." | The issuer was closed or is no longer recognised | Request changes or decline |
| "This was replaced while you reviewed." | The seller sent a newer version | Open the current submission |
| "… has no registered contact, so you can't record a confirmation yet." | The issuer's page has no contact | Ask somebody who can edit issuers to add one from the issuer's official website |
