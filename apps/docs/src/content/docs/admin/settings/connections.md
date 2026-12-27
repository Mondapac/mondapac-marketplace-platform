---
title: Keys of outside services
description: Add, test, replace or remove the keys of outside services, such as ABN Lookup, Stripe and the couriers.
reviewed: 2026-12-27
covers:
  - admin:/settings/connections
  - admin:/settings/connections/[service]
sources:
  - apps/admin/messages/en.json#connections
  - apps/admin/src/connections/connection-panel.tsx
  - apps/admin/src/connections/connection-dialogs.tsx
  - apps/api/src/modules/settings/application/connections.ts
  - apps/api/src/platform/connections/services/couriers.spec.ts
  - apps/api/src/platform/connections/services/stripe.ts
  - apps/api/src/platform/connections/services/stripe.spec.ts
---

Some features ask an outside service for information. The service gives us a key, so that it knows who asks. On this page you save that key yourself. No developer and no restart is needed.

- <i class="i-sliders"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Connections** under **Integrations**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. To change a key you also need two-step verification.

## Which services are here

| Service | What it does | Where you get the key |
| --- | --- | --- |
| **ABN Lookup** | Checks a seller's ABN and business name in the Australian Business Register | Register with ABN Lookup. The **Authentication GUID** comes by email |
| **Stripe** | Takes card payments, refunds them and pays sellers. Test mode only | Stripe, **Developers**, **API keys**: secret key and publishable key. Stripe, **Settings**, **Payment methods**: the payment method configuration |
| **Stripe webhooks** | Checks that a message about a payment or a seller's account really comes from Stripe | Stripe, **Webhooks**: the signing secret of each of the two endpoints |
| **Mondapac Drive** | Books drivers of Mondapac Drive and follows their deliveries | The API key of our merchant account and the webhook secret, both in Mondapac Drive |
| **Uber Direct** | Books Uber couriers and follows their deliveries | Uber Direct, **Management**, **Developer**: customer ID, client ID and client secret. The webhook signing key is shown when you add a webhook there |
| **Zoom2u** | Books Zoom2u couriers and follows their deliveries | Zoom2u gives an API key with a business account |
| **DoorDash Drive** | Books DoorDash couriers and follows their deliveries | DoorDash Developer Portal, **Credentials**: create an access key and copy its three values. The signing secret is shown once |
| **Australia Post** | Books parcels and follows them | Australia Post sends the API key and password after you register for its shipping API. The account number is that of our business account |

A service shows only in the countries that use it.

:::note
**Every courier is off by default.** You can save its keys before that; no order goes to it. Today a developer switches a courier on for a country.
:::

:::note
The keys of couriers can book real deliveries. You can't save them from this page on a trial installation on one computer, and the page says so before you type anything. There a developer sets them on the server.
:::

## Add a key

1. Select the service.
2. Paste the key.
3. Select **Test and save**. We ask the service one question with the key. For Stripe webhooks the button is **Save**, because these secrets cannot be tested.
4. Enter your two-step code. The key is saved, and used from then on.

A key that the service refuses is not saved. If the service does not answer, nothing is saved either, and you can choose **Save without a test** (not for Stripe).

**Nobody can see a saved key again**, you included. The page shows only its last four characters.

## Stripe

**Only test keys are accepted.** A test key starts with `sk_test_` or `pk_test_`. No real money moves with it. Live keys come later, after the security test of the platform, and with extra protection.

The three values of Stripe belong together: the secret key, the publishable key and the payment method configuration. They must come from Mondapac's own Stripe account:

- We ask Stripe which account the secret key belongs to. If it is another account, the key is refused.
- We also check that the payment method configuration belongs to that account and is in use.
- We cannot check the publishable key. After you change it, make one test payment on the buyer site.

If Stripe does not answer, nothing is saved. There is no **Save without a test** for Stripe.

A new key is used from the next payment on, also on the checkout page of the buyer site. If you remove the keys, buyers cannot pay by card: the checkout page says so and keeps their cart. Refunds and payouts wait until there is a key again. A refund waits 23 hours at most: after that a developer has to look at it, so do not leave Stripe without a key for a day.

**Stripe webhooks** has two signing secrets, because Stripe sends us messages from two places. Make both endpoints in Stripe with the same address:

| Endpoint in Stripe | What it tells us | Address |
| --- | --- | --- |
| Your own account | A payment was approved, failed or is disputed | `/payments/stripe/webhook/AU` |
| Connected accounts | A seller's payout account is ready or needs something | `/payments/stripe/webhook/AU` |

Each endpoint has a different secret. If you paste the same one twice, the page says so. Stripe can keep the old secret of an endpoint for some time when you replace it: choose 24 hours there, the same as here. If the secret leaked, do not choose 24 hours: stop the old secret in Stripe at once.

On a trial installation on one computer, save nothing under **Stripe webhooks**. The installation makes its own secrets, and a secret saved here takes their place.

## Saving a key does not switch anything on

Each service has its own switch, except Stripe, which is always on. For ABN Lookup it is **Check ABNs automatically** in **Settings**, **Seller sign-up**. It is off until you turn it on. The column **On or off** shows it. For a courier the column shows whether a developer switched it on; **Delivery fleets** in **Settings** shows the same.

The other way round works too: a service can be on without a key. Then nothing is checked until you add one, and the checks start when it is saved.

## What each status means

| Status | Meaning |
| --- | --- |
| **Not set** | There is no key |
| **Working** | The last test went well. For Stripe webhooks: a signed message came for both secrets |
| **Key refused** | The service refused the key in the last test |
| **Not checked** | The key was never tested, or the service did not answer. **Last check** says which. It also shows for a moment after the server starts |
| **Waiting for first message** | No signed message has come yet, so we don't know if the webhook secret is right. See the next part |
| **Key can't be read** | The server cannot open the saved key, so the service is not used |

**From server** beside a status means that a developer set the key on the server. A key you save here takes its place.

**Test connection** asks the service again with the key in use. It changes nothing.

## Services that send us messages

Mondapac Drive and Uber Direct send us a message when a delivery moves, and Stripe when a payment does. They sign it with the **webhook secret**, so that nobody else can write to us in their name. A test cannot check this secret. That is why the page says **Waiting for first message** until the first signed message comes, and then shows its time. A secret that a developer set on the server has no such status.

Give the service this address. Ask a developer for the start of it (the address of our API). **AU** is the country:

| Service | Address |
| --- | --- |
| Mondapac Drive | `/shipping/carriers/mondapac-drive/webhook/AU` |
| Uber Direct | `/shipping/carriers/uber-direct/webhook/AU` |
| Stripe, both endpoints | `/payments/stripe/webhook/AU` |

When you replace the webhook secret, **the old one still counts for 24 hours**. So no message is lost while you change it at the service too. The page shows until when. If you replace it twice in one day, only the last two count. If you replace another key and leave the secret blank, nothing changes for the secret.

The same is true for **Restore**: the secret you leave still counts for 24 hours. The old one stops at once when you select **Remove keys**. So if a secret leaked, do not replace it: select **Remove keys**, **A key leaked**, and then add new ones.

## Replace a key

A service with several keys says **Replace keys**, **Remove keys** and so on. Leave a field blank to keep its saved value.

Select **Replace key**, paste the new one and select **Test and save**. The key in use works until the new one is saved. The previous key is kept for 24 hours. In that time you can go back to it with **Restore**.

## Remove a key

1. Select **Remove key**.
2. Say what happened:
   - **I don't need it**: the key can be restored for 24 hours.
   - **It leaked**: this key and the previous one are deleted at once, and nothing can be restored.
3. Enter your two-step code.

You removed a key and learn later that it leaked? Select **Delete now** beside the previous key. A key that a developer set on the server cannot be deleted here: the panel stops using it, and a developer deletes it.

Without the keys of Stripe webhooks, payments are not confirmed.

Without a key nothing is checked, also when the switch is on. For ABN Lookup this means that reviewers check each ABN by hand. For a courier it means that no order goes to it, and that deliveries on their way are no longer updated. For Stripe it means that nobody can pay by card.

If a key leaked, also cancel it at the service. Deleting it here does not stop somebody else from using it.

## Example

On Monday you register with ABN Lookup and get a GUID that ends in **89cd**. You paste it, select **Test and save** and enter your code. The page shows **Working** and **Ends in 89cd**. Nothing changes for sellers yet. On Tuesday you turn on **Check ABNs automatically**, and from then on each new ABN is checked.

## Who changed what

**History** on the page of a service shows each change: when, who, and what they did. The other Platform Administrators also get a notice in their bell.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Key refused. Nothing was saved." | The service does not know this key | Compare it with the email of the service and paste it again |
| "ABN Lookup did not answer, so we could not test the key" | The service is down, or our server cannot reach it | Try again later, or select **Save without a test** |
| "This doesn't look like a valid Secret key" | Only test keys are accepted | Switch Stripe to test mode and copy the keys that start with `sk_test_` and `pk_test_` |
| "Stripe did not answer, so we could not test the keys" | Stripe is down, or our server cannot reach it | Try again in a few minutes. Stripe has no **Save without a test** |
| "All three must be from Mondapac's own Stripe account" | The key is of another Stripe account, or the payment method configuration is not turned on in Stripe | Sign in to the right account in Stripe, switch to test mode and copy the three values again |
| "The server does not know which Stripe account is ours" | The account ID is missing on the server | Ask a developer to set it |
| "Someone changed this first" | Another admin saved a change while your page was open | Look at what is saved now, then try again |
| "Too many tests" | There is a limit for tests in one hour | Wait for the time the message names |
| "You can't save the Uber Direct keys from this page" | It is a trial installation, and these keys can book real deliveries | Ask a developer to set them on the server |
| "This value is, or was just before, another key of this service" | The new webhook secret equals another key of this service, or the reverse | Make a new secret at the service. For Stripe, copy the secret of the other endpoint |
| The page keeps saying **Waiting for first message** | Nothing happened yet, or the service has another secret or address | Compare the secret and the address at the service, or send a test message there |
| "This server isn't set up to keep keys yet" | The encryption key of the server is missing | Ask a developer to set it |
