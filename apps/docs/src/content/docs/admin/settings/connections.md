---
title: Keys of outside services
description: Add, test, replace or remove the key of an outside service, such as ABN Lookup.
reviewed: 2026-12-27
covers:
  - admin:/settings/connections
  - admin:/settings/connections/[service]
sources:
  - apps/admin/messages/en.json#connections
  - apps/admin/src/connections/connection-panel.tsx
  - apps/admin/src/connections/connection-dialogs.tsx
  - apps/api/src/modules/settings/application/connections.ts
  - apps/api/src/platform/connections/services/mapbox-maps.ts
  - apps/api/src/platform/connections/services/mapbox-search.ts
---

Some features ask an outside service for information. The service gives us a key, so that it knows who asks. On this page you save that key yourself. No developer and no restart is needed.

- <i class="i-sliders"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Connections** under **Integrations**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. To change a key you also need two-step verification.

## Which services are here

| Service | What it does | Where you get the key |
| --- | --- | --- |
| **ABN Lookup** | Checks a seller's ABN and business name in the Australian Business Register | Register with ABN Lookup. The **Authentication GUID** comes by email |
| **Mapbox maps** | Draws the streets under **Deliver to** on the buyer site and under **Seller map** in this panel | In your Mapbox account, on the page **Access tokens** |
| **Mapbox address search** | Finds the address while a buyer types it under **Deliver to**, in the address book or at checkout, or a seller during sign-up | In your Mapbox account, on the page **Access tokens** |

## Add a key

1. Select the service.
2. Paste the key.
3. Select **Test and save**. We ask the service one question with the key.
4. Enter your two-step code. The key is saved, and used from then on.

A key that the service refuses is not saved. If the service does not answer, nothing is saved either, and you can choose **Save without a test**.

**Nobody can see a saved key again**, you included. The page shows only its last four characters. A value that is no secret, such as a Mapbox map token, is shown whole and has a **Copy** button.

## Saving a key does not switch anything on

Each service has its own switch. For ABN Lookup it is **Check ABNs automatically** in **Settings**, **Seller sign-up**. It is off until you turn it on. The column **On or off** shows it. The two Mapbox services have no switch: they say **Always on**.

The other way round works too: a service can be on without a key. Then nothing is checked until you add one, and the checks start when it is saved.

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

Without a token, buyers can't search or move the pin under **Deliver to**, and its map has no streets. In address forms, buyers and sellers type the whole address.

## What each status means

| Status | Meaning |
| --- | --- |
| **Not set** | There is no key |
| **Working** | The last test went well |
| **Key refused** | The service refused the key in the last test |
| **Not checked** | The key was never tested, or the service did not answer. **Last check** says which. It also shows for a moment after the server starts |
| **Key can't be read** | The server cannot open the saved key, so the service is not used |

**From server** beside a status means that a developer set the key on the server. A key you save here takes its place.

**Test connection** asks the service again with the key in use. It changes nothing.

## Replace a key

Select **Replace key**, paste the new one and select **Test and save**. The key in use works until the new one is saved. The previous key is kept for 24 hours. In that time you can go back to it with **Restore**.

## Remove a key

1. Select **Remove key**.
2. Say what happened:
   - **I don't need it**: the key can be restored for 24 hours.
   - **It leaked**: this key and the previous one are deleted at once, and nothing can be restored.
3. Enter your two-step code.

You removed a key and learn later that it leaked? Select **Delete now** beside the previous key. A key that a developer set on the server cannot be deleted here: the panel stops using it, and a developer deletes it.

Without a key nothing is checked, also when the switch is on. For ABN Lookup this means that reviewers check each ABN by hand. For Mapbox maps it means that the maps are drawn without streets, and for Mapbox address search that people type the whole address and that **Deliver to** has no search and no streets.

If a key leaked, also cancel it at the service. Deleting it here does not stop somebody else from using it.

## Example

On Monday you register with ABN Lookup and get a GUID that ends in **89cd**. You paste it, select **Test and save** and enter your code. The page shows **Working** and **Ends in 89cd**. Nothing changes for sellers yet. On Tuesday you turn on **Check ABNs automatically**, and from then on each new ABN is checked.

## Who changed what

**History** on the page of a service shows each change: when, who, and what they did. The other Platform Administrators also get a notice in their bell.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Key refused. Nothing was saved." | The service does not know this key | Copy it again from the service (for ABN Lookup, from its email) and paste it again |
| "ABN Lookup did not answer, so we could not test the key" | The service is down, or our server cannot reach it | Try again later, or select **Save without a test** |
| "Mapbox refused at least one of the two tokens" | One of the two tokens is not valid. Mapbox does not say which address it allows, and we do not say which of the two it was | Copy both again from Mapbox |
| "Mapbox maps and Mapbox address search can't share a token" | The token you pasted, or want to restore, is already used for the other service | Make another token in Mapbox |
| The map has no streets after you saved a token | The token does not allow the address of this site. Or Mapbox address search has no token: **Deliver to** needs both | Add the address to the token in Mapbox, or add a search token |
| "Someone changed this first" | Another admin saved a change while your page was open | Look at what is saved now, then try again |
| "Too many tests" | There is a limit for tests in one hour | Wait for the time the message names |
| "This server isn't set up to keep keys yet" | The encryption key of the server is missing | Ask a developer to set it |
