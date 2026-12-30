---
title: Files and images
description: How a picture or a document is checked, stored, shown and deleted.
reviewed: 2026-12-30
sources:
  - apps/api/src/platform/storage/**
  - apps/api/src/platform/images/image-pipeline.ts
  - apps/api/src/platform/malware/malware-scanner.ts
  - apps/api/src/platform/subject-keys/subject-key-service.ts
---

Sellers send pictures of products and copies of certificates. We treat every file as something a stranger made, because it is. This page is for a developer who adds an upload.

## Two kinds of file

| | Public picture | Private document |
| --- | --- | --- |
| Example | A product photo, a logo | A certificate, evidence in a dispute |
| Check | Opened and drawn again | Searched for viruses |
| Stored | In a few sizes | Encrypted |
| Who sees it | Everybody | A person with the permission |

## What happens to a picture

1. The API checks the size and the real type of the file. The name of the file says nothing.
2. It opens the picture and draws it again in the sizes we need, as JPEG, WebP and AVIF. The place where a photo was taken, and everything else hidden in the file, is gone.
3. It stores the new pictures. The file that was sent is not kept.
4. The site asks for the smallest one that fits the screen.

A refusal has a code, for example `file.unsupported-type` or `file.too-small`. The panel turns it into a sentence that says what to do.

## What happens to a document

1. The API sends the file to ClamAV, the virus scanner.
2. Only the answer "clean" lets it in. If the scanner is away, the file is refused, and the person can try again.
3. The file is encrypted with the key of the person or store it belongs to.
4. To open it, an admin needs the permission. It is opened through the API, never through an open link.

On your computer the scanner is off. To try it, run `docker compose up -d --wait clamav` and set `CLAMD_HOST=127.0.0.1` in `.env`.

## Where files are

The object store has two kinds: a folder on disk for your computer (`OBJECT_STORE_DRIVER=disk`), and an S3 bucket for a server (`s3`). The code is the same for both.

- The program makes the name of a stored file. It never uses a name from outside.
- A file is never written over. A new picture gets a new name. So a browser can keep a picture for a long time.
- To move files from disk to S3, use `pnpm --filter @mondapac/api storage:migrate`. It copies and compares, and it can run again.

## Deleting

Rows and files cannot be saved in one step. So the program marks the row first, and a timed job deletes the file after that. If the job fails, it runs again.

For a person's private data there is a second way. Each person has a key of their own. When the account is erased, this key is destroyed, and what was encrypted with it cannot be read in the live database any more. A backup made before that still holds the old key. So the erasure is complete only when that backup is deleted. If you bring a backup back, erase the account again.

## The photo studio

The studio of the seller panel cleans up a product photo. This needs much memory, so it has a process of its own: the `photo-worker`. The queue is a table in the database. The seller always sees the result and chooses.

## Example: add a picture to a new thing

You want a picture for a delivery partner.

1. Describe the sizes: one of 400 × 400, and one of 96 × 96.
2. Call the shared image code with this description. Do not open the picture yourself.
3. Store the results, then save the row with the names.
4. Add the timed job that removes files with no row.
5. Test with a text file called `logo.png`, with a very small picture and with a photo that was turned on its side.

## If something goes wrong

| You see | Look at |
| --- | --- |
| `503` with `Retry-After` | Too many files at the same moment. Try again shortly |
| `file.unreadable` | The file is damaged or empty |
| Every document is refused | The virus scanner does not run. See `CLAMD_HOST` |
| A picture is missing after a move | The name is in the row, but the file was not copied. Run the move again |
