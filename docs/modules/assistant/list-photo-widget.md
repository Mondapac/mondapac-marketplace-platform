# Buyer assistant: photo of a list, storefront widget (stage 3, S3-F)

The API side (route, limits, settings, data category) is in `list-photo.md` (PR 2064). This note
covers the storefront.

- The camera button sits left of the message box only when `GET <chatUrl>/storefront` answers
  `listPhoto: true` (switch on, basket proposals on, a limit above 0 and a vision model routed). A
  `assistant.photo-off` answer hides it for the rest of the page load.
- The picked file (JPEG, PNG, WebP, or HEIC/HEIF where the browser decodes it; at most 8 MB) is drawn
  on a canvas, turned the way the camera held it and saved again as a JPEG of at most 1568 px (quality
  0.85, white behind transparency). The canvas keeps no camera or location details. Only the base64
  goes in one `POST <chatUrl>/list-photos` body (`{data, visitor}`, CSRF token and preview header as for
  messages); the widget keeps no copy, preview URL or storage entry, and clears the file input at once.
- The buyer relay (`session-relay.ts`) passes `POST assistant/list-photos` with the 3 MiB photo body
  and waits 40 s (the API's own read limit is 30 s). Every other assistant write keeps the 16 KiB body.
- "This is how I read your list" shows each line as a text box ("2 kg rice"), "Not sure" under the
  lines the reader doubted (editing a line clears it), Remove per line, Add a line (up to 40) and
  Close list. "Find these N products" sends the kept lines (trimmed, repeats dropped) as one ordinary
  message, "Please find these products from my shopping list: a; b; c", at most 1000 characters;
  the basket planner of stage 1 answers it. Nothing reaches the conversation before the buyer presses it.
- Refusals: unreadable, no list, file refused, a file the browser cannot open, too large or too small
  each get their own line in the chat; the hourly limit shows the usual limit banner; off, paused and
  sign-in use the widget's usual states.
- Tests: `apps/web/test/assistant-list-photo.spec.tsx`, relay case in `session-relay.spec.ts`.
  Screenshots: `apps/web/test/list-photo-shots` (not in CI).
