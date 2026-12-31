---
title: Keys of outside services
description: Add, test, replace or remove the keys of outside services, such as Google and Facebook sign-in, Claude, Stripe, the couriers and Amazon SES.
reviewed: 2026-12-31
covers:
  - admin:/settings/connections
  - admin:/settings/connections/[service]
sources:
  - apps/admin/messages/en.json#connections
  - apps/admin/src/connections/connection-panel.tsx
  - apps/admin/src/connections/connection-dialogs.tsx
  - apps/admin/src/fleet-selection/couriers-card.tsx
  - apps/api/src/modules/settings/application/connections.ts
  - apps/api/src/platform/connections/services/mapbox-maps.ts
  - apps/api/src/platform/connections/services/mapbox-search.ts
  - apps/api/src/platform/connections/services/ai-routes.ts
  - apps/api/src/platform/connections/services/couriers.spec.ts
  - apps/api/src/platform/connections/services/stripe.ts
  - apps/api/src/platform/connections/services/stripe.spec.ts
---

Some features ask an outside service for information. The service gives us a key, so that it knows who asks. On this page you save that key yourself. No developer and no restart is needed.

- <i class="i-sliders"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Connections** under **Integrations**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. To change a key you also need two-step verification.

## Which services are here

| Service                      | What it does                                                                                                                  | Where you get the key                                                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Google sign-in**           | Lets buyers continue with their Google account                                                                                | Google Cloud, **Google Auth Platform**, **Clients**: the **Client ID** and **Client secret** of a "Web application" client                          |
| **Facebook sign-in**         | Lets buyers continue with their Facebook account                                                                              | Meta for Developers, your app, **App settings**, **Basic**: the **App ID** and **App secret**                                                       |
| **ABN Lookup**               | Checks a seller's ABN and business name in the Australian Business Register                                                   | Register with ABN Lookup. The **Authentication GUID** comes by email                                                                                |
| **Mapbox maps**              | Draws the map under **Deliver to** on the buyer site and the streets of **Seller map** in this panel                             | In your Mapbox account, on the page **Access tokens**                                                                                               |
| **Mapbox address search**    | Finds the address while a buyer types it under **Deliver to**, in the address book or at checkout, or a seller during sign-up | In your Mapbox account, on the page **Access tokens**                                                                                               |
| **Claude on Amazon Bedrock** | Lets AI features use Claude on Amazon's servers in Sydney                                                                     | In Mondapac's AWS account                                                                                                                           |
| **Claude at Anthropic**      | The same, straight from Anthropic, with invented text only. You see it on test servers, never on the live site                | In Mondapac's Anthropic account                                                                                                                     |
| **Mondapac Intelligence**    | Lets AI features use Mondapac's own model                                                                                     | From the team that runs the model                                                                                                                   |
| **Stripe**                   | Takes card payments, refunds them and pays sellers. Test keys only                                                            | Stripe, **Developers**, **API keys**: secret key and publishable key. Stripe, **Settings**, **Payment methods**: the payment method configuration   |
| **Stripe webhooks**          | Checks that a message about a payment or a seller's account really comes from Stripe                                          | Stripe, **Webhooks**: the signing secret of each of the two endpoints                                                                               |
| **Mondapac Drive**           | Books drivers of Mondapac Drive and follows their deliveries                                                                  | The API key of our merchant account and the webhook secret, both in Mondapac Drive                                                                  |
| **Uber Direct**              | Books Uber couriers and follows their deliveries                                                                              | Uber Direct, **Management**, **Developer**: customer ID, client ID and client secret. The webhook signing key is shown when you add a webhook there |
| **Zoom2u**                   | Books Zoom2u couriers and follows their deliveries                                                                            | Zoom2u gives an API key with a business account                                                                                                     |
| **DoorDash Drive**           | Books DoorDash couriers and follows their deliveries                                                                          | DoorDash Developer Portal, **Credentials**: create an access key and copy its three values. The signing secret is shown once                        |
| **Australia Post**           | Books parcels and follows them                                                                                                | Australia Post sends the API key and password after you register for its shipping API. The account number is that of our business account           |
| **Amazon SES** | Sends the emails of the site from Sydney. It takes two values: **Access key ID** and **Secret access key** | A developer creates an access key in AWS for a user that can only send email |

A service shows only in the countries that use it.

:::note
**Every courier is off by default.** You can save its keys before that; no order goes to it. You turn it on yourself: see [Turn a courier on or off](#turn-a-courier-on-or-off).
:::

:::note
The keys of couriers can book real deliveries. You can't save them from this page on a trial installation on one computer, and the page says so before you type anything. There a developer sets them on the server. The key of Amazon SES can send real email: it can be saved only on the live site.
:::

## Add a key

1. Select the service.
2. Paste the key.
3. Select **Test and save**. We ask the service one question with the key. For Stripe webhooks the button is **Save**, because these secrets cannot be tested.
4. Enter your two-step code. The key is saved. ABN Lookup uses it from then on. An AI key first needs its account confirmed.

The key of **Mondapac Intelligence** can't be tested yet, so its button says **Save**.

A key that the service refuses is not saved. If the service does not answer, nothing is saved either, and you can choose **Save without a test** (not for Stripe or Amazon SES).

**Nobody can see a saved key again**, you included. The page shows only its last four characters. The **Client ID** of Google, the **App ID** of Facebook and the token of a Mapbox map are not secret, so the page shows them in full, with a **Copy** button.

## AI keys: confirm the account

A saved AI key is not used yet. The rules on keeping and using what customers write belong to one account, and a key does not show whose account it is. So we ask you.

1. Look up where the key was made. It must be Mondapac's own account.
2. Open the service. At the top it says **This key is not used yet**.
3. Select **Confirm account**, tick the box and select **Confirm account** again.
4. Enter your two-step code.

Every new AI key needs this again. **From the moment you save a new key, the old one stops**, and the service is off until you confirm the new one. If you are not sure whose key it is, don't confirm it. Remove it.

## The redirect address of Google and Facebook

After a buyer signs in at Google or Facebook, they come back to our site at one fixed address. Google and Facebook must know this address, or they refuse the sign-in.

1. Open **Google sign-in** or **Facebook sign-in** on this page.
2. Beside **Redirect address**, select **Copy**.
3. Paste it at Google under **Authorized redirect URIs**, or at Meta under **Valid OAuth Redirect URIs**. It must be exactly the same.

A test version of the platform needs its own Google client and its own Facebook app. Never paste the keys of the real site there.

**Test and save** does not check this address. After saving, sign in once on the site yourself.

## Keys and on/off switches

Saving a key moves no switch. Each service has its own. For ABN Lookup it is **Check ABNs automatically** in **Settings**, **Seller sign-up**. It is off until you turn it on. AI features have their switches in **Settings**, **AI Gateway**, and all of them are off today. An AI key also doesn't change the other conditions for using AI. The column **On or off** shows it. The two Mapbox services and Stripe have no switch: they say **Always on**. For Amazon SES it is **Send email through Amazon SES** in [Email sending](/admin/settings/email-sending/), off until you turn it on.

Google and Facebook sign-in have their switches in **Settings**, **Buyer sign-in**:

- **Google** is on from the start. **When you save its first key, buyers soon see Continue with Google.** To wait, open **Settings**, **Buyer sign-in** and turn Google off first.
- **Facebook** is off by default. It stays off until you turn it on.

The other way round works too: a service can be on without a key. Then it does nothing until you add one, and it starts when the key is saved.

For a courier the switch is on **Delivery fleets** in **Settings**. The column **On or off** shows it.

## Stripe

**Only test keys can be saved here.** A test key starts with `sk_test_` or `pk_test_`. No real money moves with it.

On a site that takes real payments (off by default), a developer sets the live keys on the server. This page then says so, and nobody can change or remove the Stripe keys here. To stop payments at once, for example after a leak, cancel the key in Stripe.

The three values of Stripe belong together: the secret key, the publishable key and the payment method configuration. They must come from Mondapac's own Stripe account:

- We ask Stripe which account the secret key belongs to. If it is another account, the key is refused.
- We also check that the payment method configuration belongs to that account and is in use.
- We cannot check the publishable key. After you change it, make one test payment on the buyer site.

If Stripe does not answer, nothing is saved. There is no **Save without a test** for Stripe.

A new key is used from the next payment on, also on the checkout page of the buyer site. If you remove the keys, buyers cannot pay by card: the checkout page says so and keeps their cart. Refunds and payouts wait until there is a key again. A refund waits 23 hours at most: after that a developer has to look at it, so do not leave Stripe without a key for a day.

**Stripe webhooks** has two signing secrets, because Stripe sends us messages from two places. Make both endpoints in Stripe with the same address:

| Endpoint in Stripe | What it tells us                                      | Address                       |
| ------------------ | ----------------------------------------------------- | ----------------------------- |
| Your own account   | A payment was approved, failed or is disputed         | `/payments/stripe/webhook/AU` |
| Connected accounts | A seller's payout account is ready or needs something | `/payments/stripe/webhook/AU` |

Each endpoint has a different secret. If you paste the same one twice, the page says so. Stripe can keep the old secret of an endpoint for some time when you replace it: choose 24 hours there, the same as here. If the secret leaked, do not choose 24 hours: stop the old secret in Stripe at once.

On a trial installation on one computer, save nothing under **Stripe webhooks**. The installation makes its own secrets, and a secret saved here takes their place.

## The tokens of Mapbox maps

Mapbox maps has two tokens, one for the buyer site and one for this panel. A browser needs them to draw a map, so anyone who can open the map can see its token. Two things keep them safe:

- Use only a **public** token. It starts with **pk.** A secret token (**sk.**) cannot be saved here.
- In Mapbox, limit each token to the address of its site under **URL restrictions**. You can use one token for both if it allows both addresses.

A **style** is the look of a map. Leave the three styles blank for the standard ones. To go back to a standard style later, enter its address, for example `mapbox://styles/mapbox/streets-v12`.

**Test and save** asks Mapbox whether the tokens are valid. It cannot see which addresses they allow. So open **Seller map** and **Deliver to** once after you saved.

Until you save tokens here, the maps use the tokens a developer set on the server, if there are any. The status still says **Not set**. After the first save only the tokens of this page count. Without a token both maps still work, but are drawn without streets.

A new token is on the maps within about half a minute. A page that is already open keeps the old one until it is loaded again.

## The token of Mapbox address search

This token stays on our server. No browser, no buyer and no seller ever sees it, and this page shows only its last four characters.

- Make a token for the search alone. It may start with **pk.** or **sk.** The token of a map is refused here, because everybody can read that one.
- Do **not** set **URL restrictions** on it. The search is asked by our server, not by a web page. **Test and save** cannot see this, so search for an address under **Deliver to** once after you saved.
- Every search costs money at Mapbox. Set a usage alert in your Mapbox account first. We also limit how often one person can search.

The search looks only in the country of your market. Mapbox gets what is typed, a buyer's saved or guessed suburb, and the place of the pin, or of the device if the buyer shares it. It never gets a name or an account.

Without a token, buyers type their suburb and postcode under **Deliver to**, and there is no map. In address forms, buyers and sellers type the whole address.

## Turn a courier on or off

The part **Couriers** on **Delivery fleets** in **Settings** has one switch for each courier. You see it when you may see both this page and **Delivery fleets**, and you can use it when you may change the keys.

1. Save the keys of the courier first, on this page.
2. Open **Settings**, **Delivery fleets**, and go to **Couriers**.
3. Select the switch, read what will happen, and select **Turn on** or **Turn off**.
4. Enter your two-step code. The change counts within a minute.

**When you turn a courier on**, new orders can go to it. Its deliveries can be real and cost money. Which courier gets an order is still decided by the other settings on that page.

**When you turn a courier off**, no new order goes to it. Deliveries on their way go on: we still follow them, and you can still cancel them. Keep the keys until the last one has arrived.

A courier that is on but has no usable keys gets no orders. The page says so and links to its keys. The switch stays where you put it when you remove the keys: if you add keys again later, orders start again. Turn the courier off first if you do not want that.

## What each status means

| Status                        | Meaning                                                                                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Not set**                   | There is no key                                                                                                                        |
| **Working**                   | The last test went well. For Stripe webhooks: a signed message came for both secrets                                                   |
| **Key refused**               | The service refused the key in the last test                                                                                           |
| **Not checked**               | The key was never tested, or the service did not answer. **Last check** says which. It also shows for a moment after the server starts |
| **Account not confirmed**     | An AI key is saved and waits for you. It is not used yet                                                                               |
| **Not used here**             | This server may not use the service. You can only remove the key                                                                       |
| **Waiting for first message** | No signed message has come yet, so we don't know if the webhook secret is right. See the next part                                     |
| **Key can't be read**         | The server cannot open the saved key, so the service is not used                                                                       |

**From server** beside a status means that a developer set the key on the server. A key you save here takes its place.

**Test connection** asks the service again with the key in use. It changes nothing.

## Services that send us messages

Mondapac Drive and Uber Direct send us a message when a delivery moves, and Stripe when a payment does. They sign it with the **webhook secret**, so that nobody else can write to us in their name. A test cannot check this secret. That is why the page says **Waiting for first message** until the first signed message comes, and then shows its time. A secret that a developer set on the server has no such status.

Give the service this address. Ask a developer for the start of it (the address of our API). **AU** is the country:

| Service                | Address                                        |
| ---------------------- | ---------------------------------------------- |
| Mondapac Drive         | `/shipping/carriers/mondapac-drive/webhook/AU` |
| Uber Direct            | `/shipping/carriers/uber-direct/webhook/AU`    |
| Stripe, both endpoints | `/payments/stripe/webhook/AU`                  |

When you replace the webhook secret, **the old one still counts for 24 hours**. So no message is lost while you change it at the service too. The page shows until when. If you replace it twice in one day, only the last two count. If you replace another key and leave the secret blank, nothing changes for the secret.

The same is true for **Restore**: the secret you leave still counts for 24 hours. The old one stops at once when you select **Remove keys**. So if a secret leaked, do not replace it: select **Remove keys**, **A key leaked**, and then add new ones.

## Replace a key

A service with several keys says **Replace keys**, **Remove keys** and so on. Leave a field blank to keep its saved value.

Select **Replace key**, paste the new one and select **Test and save**. The key in use works until the new one is saved. If it is an AI key, confirm the account of the new one. The previous key is kept for 24 hours. In that time you can go back to it with **Restore**. An AI key that you restore may need its account confirmed again.

**Take care with the App ID of Facebook.** Facebook gives each buyer a different number for each app. With another **App ID**, buyers who connected Facebook before can't log in with Facebook any more, and can't connect it again. They can still log in with their email. The page warns you, and you tick a box to confirm it. A new **App secret** for the same app changes nothing for buyers. The same is true for the **Client ID** and **Client secret** of Google: buyers stay connected.

## Remove a key

1. Select **Remove key**.
2. Say what happened:
   - **I don't need it**: the key can be restored for 24 hours.
   - **It leaked**: this key and the previous one are deleted at once, and nothing can be restored.
3. Enter your two-step code.

You removed a key and learn later that it leaked? Select **Delete now** beside the previous key. A key that a developer set on the server cannot be deleted here: the panel stops using it, and a developer deletes it.

Without a key the service does nothing, also when the switch is on. For ABN Lookup this means that reviewers check each ABN by hand. For Google and Facebook the button disappears from the site, and buyers log in with their email. The Mapbox maps are drawn without streets. Without Mapbox address search people type the whole address, and **Deliver to** has no search and no streets. Without the keys of a courier no order goes to it, and deliveries on their way are no longer updated. Without the keys of Stripe nobody can pay by card, and without those of Stripe webhooks payments are not confirmed. Without a key for Amazon SES **no email goes out** while its switch is on: no sign-in codes, no password links and no order emails.

If a key leaked, also cancel it at the service. For **Mondapac Intelligence**, ask the team that runs the model to cancel it. Deleting it here does not stop somebody else from using it.

## Example

On Monday you register with ABN Lookup and get a GUID that ends in **89cd**. You paste it, select **Test and save** and enter your code. The page shows **Working** and **Ends in 89cd**. Nothing changes for sellers yet. On Tuesday you turn on **Check ABNs automatically**, and from then on each new ABN is checked.

## Who changed what

**History** on the page of a service shows each change: when, who, and what they did. The other Platform Administrators also get a notice in their bell.

## If something goes wrong

| What you see                                                        | Why                                                                                                                        | What to do                                                                                                      |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| "Key refused. Nothing was saved."                                   | The service does not know this key                                                                                         | Compare every value with the one at the service, then paste it again. For ABN Lookup, look in the email you got |
| "ABN Lookup did not answer, so we could not test the key"           | The service is down, or our server cannot reach it                                                                         | Try again later, or select **Save without a test**                                                              |
| Google or Facebook shows an error about the redirect address        | The address is missing there, or is not exactly the same                                                                   | Copy the **Redirect address** from this page again                                                              |
| "Mapbox refused at least one of the two tokens"                     | One of the two tokens is not valid. Mapbox does not say which address it allows, and we do not say which of the two it was | Copy both again from Mapbox                                                                                     |
| "Mapbox maps and Mapbox address search can't share a token"         | The token you pasted, or want to restore, is already used for the other service                                            | Make another token in Mapbox                                                                                    |
| There is no map, or it does not load, after you saved a token       | The token does not allow the address of this site. Or Mapbox address search has no token: **Deliver to** needs both        | Add the address to the token in Mapbox, or add a search token                                                   |
| "This doesn't look like a valid Secret key"                         | Only test keys can be saved here                                                                                           | Switch Stripe to test mode and copy the keys that start with `sk_test_` and `pk_test_`                          |
| "Stripe did not answer, so we could not test the keys"              | Stripe is down, or our server cannot reach it                                                                              | Try again in a few minutes. Stripe has no **Save without a test**                                               |
| "All three must be from Mondapac's own Stripe account"              | The key is of another Stripe account, or the payment method configuration is not turned on in Stripe                       | Sign in to the right account in Stripe, switch to test mode and copy the three values again                     |
| "The server does not know which Stripe account is ours"             | The account ID is missing on the server                                                                                    | Ask a developer to set it                                                                                       |
| "Someone changed this first"                                        | Another admin saved a change while your page was open                                                                      | Look at what is saved now, then try again                                                                       |
| "Too many tests"                                                    | There is a limit for tests in one hour                                                                                     | Wait for the time the message names                                                                             |
| "This server keeps test keys only. Save this key on the live site." | A test computer keeps test keys only. The keys of Claude on Amazon Bedrock and Mondapac Intelligence are for the live site | Save it on the live site                                                                                        |
| "You can't save the Uber Direct keys from this page"                | It is a trial installation, and these keys can book real deliveries                                                        | Ask a developer to set them on the server                                                                       |
| "This value is, or was just before, another key of this service"    | The new webhook secret equals another key of this service, or the reverse                                                  | Make a new secret at the service. For Stripe, copy the secret of the other endpoint                             |
| The page keeps saying **Waiting for first message**                 | Nothing happened yet, or the service has another secret or address                                                         | Compare the secret and the address at the service, or send a test message there                                 |
| "This server isn't set up to keep keys yet"                         | The encryption key of the server is missing                                                                                | Ask a developer to set it                                                                                       |
