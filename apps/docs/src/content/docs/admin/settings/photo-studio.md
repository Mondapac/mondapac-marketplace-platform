---
title: Photo studio
description: Set how product photos look, process old photos again, and check whether a photo is ours.
reviewed: 2026-12-30
offByDefault:
  switch: Photo studio
  where: Settings, Photo studio. The cutout engine on the same page has a switch of its own
  before:
    - The look was checked in the preview
covers:
  - admin:/settings/photo-studio
sources:
  - apps/admin/messages/en.json#photo-cutout
  - apps/admin/src/photo-cutout/**
---

The photo studio gives all product photos the same look: a square frame, a clean background, the product in the middle with a soft shadow, and a gentle correction of light and colour.

- <i class="i-image"></i> **Where:** open **Settings**, then **Photo studio** under **Catalogue**.
- <i class="i-users"></i> **Who can use it:** admins whose role has `catalog.photo-cutout.manage`. Most changes ask for a two-step code.

![The Photo studio with the background, the size of the product, the shadow and the live preview](../../../../assets/admin/rest/photo-studio.webp)

## Set the look

1. Turn the **Photo studio** on.
2. Choose the background colour, how much of the frame the product fills, the shadow and the retouch. The preview shows it at once on a sample.
3. Save and enter your two-step code.

New photos use the new look. Older photos keep theirs. Sellers can still choose their original photo.

## Process old photos again

Save the settings first. Then select **Re-process all photos**. The window says how many photos there are and how long it takes. The shop shows each new version when it is ready.

## The cutout engine

The engine removes the background of a photo. It is **off** at the start, because it makes the server slow. When you turn it on, a warning comes first, and a banner stays on every page of the panel. You set how many photos it may cut out in 24 hours. When the server is busy it pauses by itself, and photos get the studio look without it.

## Check whether a photo is ours

While **Invisible mark** is on, new studio photos carry a mark that nobody can see. If you find a photo on another website:

1. Save the picture as you found it. Do not crop it or change its size.
2. Under **Check a photo**, select **Choose a picture…**.
3. If the mark is found, you see the product and the seller. **No mark found** does not prove that a photo is not ours, because a cropped or smaller copy loses the mark.

## Example

A seller writes that another site uses the photo of their honey. Tom saves the picture and checks it. The page shows **Mondapac mark found**, the product and the seller. He now has a fact to send with the complaint.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "The photo studio is off. Turn it on above to re-process photos." | Nothing is processed while it is off | Turn it on and save |
| "The photo cutout engine is on" on every page | The engine works, and the site may be slower | Turn it off if you do not need it |
| "This file type can't be checked." | The picture has another format | Use a JPEG, PNG, WebP or AVIF picture |
