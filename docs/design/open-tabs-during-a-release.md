# Open tabs during a release

A tab that was open before a release may ask for a build file (`/_next/static/...`) that the new
build no longer has. Rules for the panels and the buyer site:

- **A missing build file is a plain 404, never HTML.** With HTML and status 200 the browser takes the
  answer for the script, and the page waits for it without end. In a panel with a page for unknown
  addresses (`app/(shell)/[...missing]`) that page would answer, so `MISSING_FILES` in
  `next.config.ts` sends `/_next/*` and `/favicon.ico` to `app/missing-file` first. Next.js itself
  answers 404 where no such page exists (buyer site).
- **The error page never reloads by itself.** The reader presses Try again. `retryRoute`
  (`packages/ui/src/shell/retry-route.ts`) reloads for a `ChunkLoadError` and for an
  `UnrecognizedActionError`, because both fail again on each render. Every `error.tsx` uses it.
- **A server action of the old build is refused by the new one.** The call rejects. A form with typed
  text catches that, stays on the page and says why (`apps/web/src/help/contact-form.tsx`).
- **A part loaded later must not take the page down.** A `lazy` component inside a page with a form
  needs a substitute for a failed load, else the error page replaces the form and what was typed.
  Example: `apps/web/src/delivery/delivery-map.tsx` falls back to the drawn map.

Still open: Next.js loads the whole page again when a link is followed or `router.refresh()` runs in a
tab of an older build. A form with `useUnsavedChangesGuard` makes the browser ask first; other typed text
on the page is lost (`FE-20261230-refresh-reloads-old-tabs`).
