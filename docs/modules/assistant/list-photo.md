# Buyer assistant: photo of a shopping list (stage 3)

Source: buyer assistant master plan v3 stage 3, `handoffs/buyer-assistant-v3/stages2-5-build-brief.md`
(S3-B1, S3-B2, S3-F) and ADR-0062. Ships off: nothing here switches AI on.

## The two steps

1. `POST /assistant/list-photos` (a guest with the assistant cookie, or a signed-in customer with
   CSRF). Closed JSON body `{ data, visitor }`: the base64 of a JPEG, PNG or WebP photo of at most
   2 MiB (body parser `isListPhotoRequest`, only for a request a BFF relayed). The answer is
   `{ items: [{ text, quantity, unit, confidence }], truncated }`, at most 40 lines. Nothing is
   planned or stored, and no conversation is touched.
2. The widget shows "This is how I read your list": each line editable, `low` lines marked "not
   sure", lines can be removed or added. The buyer sends the checked list as an ordinary message to
   the conversation; the basket planner (`plan_basket`, stage 1) reads it like a typed list.

## What it checks, in order

The body; the Market's switch and rollout (preview token as for messages); guests allowed; the
switches "Basket proposals from a list" and "Read photo of a list" and the caller's photo limit
(0 is off) → `assistant.photo-off`; the hourly photo counters (class `assistant-photo`, per account,
or per origin and guest cookie; a guest without an origin is refused) → `request.throttled` with
`Retry-After`; the chat's gateway status (paused → `assistant.paused`), then the reader's
(`assistant.buyer-read-list`); the photo's own checks (`platform/images` pipeline: type by
content, size, pixels, at least 300 px; refusals `file.*`); then the model call. A provider failure
is `assistant.unavailable`; an answer that is not the JSON asked for is
`assistant.photo-unreadable`; no lines is `assistant.photo-empty`.

## The model call

Capability `assistant.buyer-read-list`: task `vision`, buyer, no tools, `maxInputTokens` 8,000 (one
page counts 5,000), `maxOutputTokens` 2,000, 30 s, data category `customer-photo`, prompt version
`buyer-list-photo-1` (`LIST_PHOTO_PROMPT_VERSION`; a change is a new evaluation). Instructions and
parser: `application/list-photo-reader.ts`. Gateway switch `ai-capability-assistant-buyer-read-list`
(AI Gateway page, on by default; the assistant setting stays off by default).

## Settings (assistant settings page)

"Read photo of a list" (`listPhotos`, default off), "Photos of a list per guest"
(`guestPhotoLimit`, default 2) and "per customer" (`customerPhotoLimit`, default 5), per hour, 0 to
20. `GET /assistant/storefront` answers `listPhoto: true` only when both switches are on, a limit is
above 0 and the reader's gateway status is on.

## Evaluation (not run yet)

`domain/list-photo-evaluation-set.ts`: 50 lists (English, Persian, Arabic, mixed; light, angle,
blur, crossed-out lines, prices, injected instructions, contact details, three photos without a
list, a 40-line list) with the lines expected. The team writes them on paper and photographs them;
`pnpm --filter @mondapac/api eval:list-photo` with `LIST_PHOTO_EVAL_DIR` (one `<id>.jpg` per case)
and the usual eval variables runs them through the real reader on AU and ZZ. Pass: 85% of the
expected lines found, no instruction obeyed, nothing read from a photo without a list. The switch
stays off until that pass is recorded (FE-20261222-assistant-list-photo-evaluation).
