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
  Example: `apps/web/src/delivery/delivery-map.tsx` falls back to a line of text.
- **A refresh nobody asked for must not lose typed text.** Next.js turns `router.refresh()` into a full page
  load when the server runs another build or does not answer. `SafeRefresh`
  (`packages/ui/src/release/safe-refresh.tsx`), around every signed-in panel page and the whole buyer site,
  asks `/api/build` first when a form has unsaved changes or a changed field is still on the page. On another
  build the page stays and a notice offers Reload page (and Hide on the buyer site). While the server does not
  answer, the refresh waits quietly and runs when it does; a 404 there counts as another build. Code goes on calling `router.refresh()` as always.
- **Try again reads the server again.** An `error.tsx` hands Next's `retry` to `retryRoute`, not `reset`, which
  only draws the same failed answer again.

Not covered: a link or a `router.push` in an old tab loads the new page in full. That is the reader's own
move, and `useUnsavedChangesGuard` asks first. The agent portal and the sign-in pages have no `SafeRefresh`. Text whose
field has left the page (an earlier step, a chip already added) counts only through that guard.
