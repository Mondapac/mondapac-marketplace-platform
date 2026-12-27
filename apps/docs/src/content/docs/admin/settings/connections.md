---
title: Keys of outside services
description: Add, test, replace or remove the key of an outside service, such as ABN Lookup or Claude.
reviewed: 2026-12-27
covers:
  - admin:/settings/connections
  - admin:/settings/connections/[service]
sources:
  - apps/admin/messages/en.json#connections
  - apps/admin/src/connections/connection-panel.tsx
  - apps/admin/src/connections/connection-dialogs.tsx
  - apps/api/src/modules/settings/application/connections.ts
  - apps/api/src/platform/connections/services/ai-routes.ts
---

Some features ask an outside service for information. The service gives us a key, so that it knows who asks. On this page you save that key yourself. No developer and no restart is needed.

- <i class="i-sliders"></i> **Where:** in the menu of the admin panel, open **Settings**, then **Connections** under **Integrations**.
- <i class="i-users"></i> **Who can use it:** Platform Administrators. To change a key you also need two-step verification.

## Which services are here

| Service | What it does | Where you get the key |
| --- | --- | --- |
| **ABN Lookup** | Checks a seller's ABN and business name in the Australian Business Register | Register with ABN Lookup. The **Authentication GUID** comes by email |
| **Claude on Amazon Bedrock** | Lets AI features use Claude on Amazon's servers in Sydney | In Mondapac's AWS account |
| **Claude at Anthropic** | The same, straight from Anthropic, with invented text only. You see it on test servers, never on the live site | In Mondapac's Anthropic account |
| **Mondapac Intelligence** | Lets AI features use Mondapac's own model | From the team that runs the model |

## Add a key

1. Select the service.
2. Paste the key.
3. Select **Test and save**. We ask the service one question with the key.
4. Enter your two-step code. The key is saved. ABN Lookup uses it from then on. An AI key first needs its account confirmed.

The key of **Mondapac Intelligence** can't be tested yet, so its button says **Save**.

A key that the service refuses is not saved. If the service does not answer, nothing is saved either, and you can choose **Save without a test**.

**Nobody can see a saved key again**, you included. The page shows only its last four characters.

## AI keys: confirm the account

A saved AI key is not used yet. The rules on keeping and using what customers write belong to one account, and a key does not show whose account it is. So we ask you.

1. Look up where the key was made. It must be Mondapac's own account.
2. Open the service. At the top it says **This key is not used yet**.
3. Select **Confirm account**, tick the box and select **Confirm account** again.
4. Enter your two-step code.

Every new AI key needs this again. **From the moment you save a new key, the old one stops**, and the service is off until you confirm the new one. If you are not sure whose key it is, don't confirm it. Remove it.

## Saving a key does not switch anything on

Each service has its own switch. For ABN Lookup it is **Check ABNs automatically** in **Settings**, **Seller sign-up**. It is off until you turn it on. AI features have their switches in **Settings**, **AI Gateway**, and all of them are off today. An AI key also doesn't change the other conditions for using AI. The column **On or off** shows it.

The other way round works too: a service can be on without a key. Then nothing is checked until you add one, and the checks start when it is saved.

## What each status means

| Status | Meaning |
| --- | --- |
| **Not set** | There is no key |
| **Working** | The last test went well |
| **Key refused** | The service refused the key in the last test |
| **Not checked** | The key was never tested, or the service did not answer. **Last check** says which. It also shows for a moment after the server starts |
| **Account not confirmed** | An AI key is saved and waits for you. It is not used yet |
| **Not used here** | This server may not use the service. You can only remove the key |
| **Key can't be read** | The server cannot open the saved key, so the service is not used |

**From server** beside a status means that a developer set the key on the server. A key you save here takes its place.

**Test connection** asks the service again with the key in use. It changes nothing.

## Replace a key

Select **Replace key**, paste the new one and select **Test and save**. The key in use works until the new one is saved. If it is an AI key, confirm the account of the new one. The previous key is kept for 24 hours. In that time you can go back to it with **Restore**. An AI key that you restore may need its account confirmed again.

## Remove a key

1. Select **Remove key**.
2. Say what happened:
   - **I don't need it**: the key can be restored for 24 hours.
   - **It leaked**: this key and the previous one are deleted at once, and nothing can be restored.
3. Enter your two-step code.

You removed a key and learn later that it leaked? Select **Delete now** beside the previous key. A key that a developer set on the server cannot be deleted here: the panel stops using it, and a developer deletes it.

Without a key nothing is checked, also when the switch is on. For ABN Lookup this means that reviewers check each ABN by hand.

If a key leaked, also cancel it at the service. For **Mondapac Intelligence**, ask the team that runs the model to cancel it. Deleting it here does not stop somebody else from using it.

## Example

On Monday you register with ABN Lookup and get a GUID that ends in **89cd**. You paste it, select **Test and save** and enter your code. The page shows **Working** and **Ends in 89cd**. Nothing changes for sellers yet. On Tuesday you turn on **Check ABNs automatically**, and from then on each new ABN is checked.

## Who changed what

**History** on the page of a service shows each change: when, who, and what they did. The other Platform Administrators also get a notice in their bell.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "Key refused. Nothing was saved." | The service does not know this key | Compare it with the email of the service and paste it again |
| "ABN Lookup did not answer, so we could not test the key" | The service is down, or our server cannot reach it | Try again later, or select **Save without a test** |
| "Someone changed this first" | Another admin saved a change while your page was open | Look at what is saved now, then try again |
| "Too many tests" | There is a limit for tests in one hour | Wait for the time the message names |
| "This server keeps test keys only. Save this key on the live site." | A test computer keeps test keys only. The keys of Claude on Amazon Bedrock and Mondapac Intelligence are for the live site | Save it on the live site |
| "This server isn't set up to keep keys yet" | The encryption key of the server is missing | Ask a developer to set it |
