---
title: Keys of outside services
description: Add, test, replace or remove the keys of outside services, such as Google and Facebook sign-in or ABN Lookup.
reviewed: 2026-12-27
covers:
  - admin:/settings/connections
  - admin:/settings/connections/[service]
sources:
  - apps/admin/messages/en.json#connections
  - apps/admin/src/connections/connection-panel.tsx
  - apps/admin/src/connections/connection-dialogs.tsx
  - apps/api/src/modules/settings/application/connections.ts
---

Some features ask an outside service for information. The service gives us a key, so that it knows who asks. On this page you save that key yourself. No developer and no restart is needed.

- <i class="i-sliders"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Connections** under **Integrations**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. To change a key you also need two-step verification.

## Which services are here

| Service | What it does | Where you get the key |
| --- | --- | --- |
| **Google sign-in** | Lets buyers continue with their Google account | Google Cloud, **Google Auth Platform**, **Clients**: the **Client ID** and **Client secret** of a "Web application" client |
| **Facebook sign-in** | Lets buyers continue with their Facebook account | Meta for Developers, your app, **App settings**, **Basic**: the **App ID** and **App secret** |
| **ABN Lookup** | Checks a seller's ABN and business name in the Australian Business Register | Register with ABN Lookup. The **Authentication GUID** comes by email |

## Add a key

1. Select the service.
2. Paste the key.
3. Select **Test and save**. We ask the service one question with the key.
4. Enter your two-step code. The key is saved, and used from then on.

A key that the service refuses is not saved. If the service does not answer, nothing is saved either, and you can choose **Save without a test**.

**Nobody can see a saved key again**, you included. The page shows only its last four characters. The **Client ID** of Google and the **App ID** of Facebook are not secret, so the page shows them in full.

## The redirect address of Google and Facebook

After a buyer signs in at Google or Facebook, they come back to our site at one fixed address. Google and Facebook must know this address, or they refuse the sign-in.

1. Open **Google sign-in** or **Facebook sign-in** on this page.
2. Beside **Redirect address**, select **Copy**.
3. Paste it at Google under **Authorized redirect URIs**, or at Meta under **Valid OAuth Redirect URIs**. It must be exactly the same.

A test version of the platform needs its own Google client and its own Facebook app. Never paste the keys of the real site there.

**Test and save** does not check this address. After saving, sign in once on the site yourself.

## Keys and on/off switches

Saving a key moves no switch. Each service has its own. For ABN Lookup it is **Check ABNs automatically** in **Settings**, **Seller sign-up**. It is off until you turn it on. The column **On or off** shows it.

Google and Facebook sign-in have their switches in **Settings**, **Buyer sign-in**:

- **Google** is on from the start. **When you save its first key, buyers soon see Continue with Google.** To wait, open **Settings**, **Buyer sign-in** and turn Google off first.
- **Facebook** is off by default. It stays off until you turn it on.

The other way round works too: a service can be on without a key. Then it does nothing until you add one, and it starts when the key is saved.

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

**Take care with the App ID of Facebook.** Facebook gives each buyer a different number for each app. With another **App ID**, buyers who connected Facebook before can't log in with Facebook any more, and can't connect it again. They can still log in with their email. The page warns you, and you tick a box to confirm it. A new **App secret** for the same app changes nothing for buyers. The same is true for the **Client ID** and **Client secret** of Google: buyers stay connected.

## Remove a key

1. Select **Remove key**.
2. Say what happened:
   - **I don't need it**: the key can be restored for 24 hours.
   - **It leaked**: this key and the previous one are deleted at once, and nothing can be restored.
3. Enter your two-step code.

You removed a key and learn later that it leaked? Select **Delete now** beside the previous key. A key that a developer set on the server cannot be deleted here: the panel stops using it, and a developer deletes it.

Without a key the service does nothing, also when the switch is on. For ABN Lookup this means that reviewers check each ABN by hand. For Google and Facebook the button disappears from the site, and buyers log in with their email.

If a key leaked, also cancel it at the service. Deleting it here does not stop somebody else from using it.

## Example

On Monday you register with ABN Lookup and get a GUID that ends in **89cd**. You paste it, select **Test and save** and enter your code. The page shows **Working** and **Ends in 89cd**. Nothing changes for sellers yet. On Tuesday you turn on **Check ABNs automatically**, and from then on each new ABN is checked.

## Who changed what

**History** on the page of a service shows each change: when, who, and what they did. The other Platform Administrators also get a notice in their bell.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Key refused. Nothing was saved." | The service does not know this key | Compare every value with the one at the service, then paste it again. For ABN Lookup, look in the email you got |
| "ABN Lookup did not answer, so we could not test the key" | The service is down, or our server cannot reach it | Try again later, or select **Save without a test** |
| Google or Facebook shows an error about the redirect address | The address is missing there, or is not exactly the same | Copy the **Redirect address** from this page again |
| "Someone changed this first" | Another admin saved a change while your page was open | Look at what is saved now, then try again |
| "Too many tests" | There is a limit for tests in one hour | Wait for the time the message names |
| "This server isn't set up to keep keys yet" | The encryption key of the server is missing | Ask a developer to set it |
