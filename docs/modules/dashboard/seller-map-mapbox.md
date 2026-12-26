# Seller map: the Mapbox token and what to check before a release

The page Analytics > Seller map (ADR-0074) draws its own plain map until the panel has a Mapbox token.
With one, Mapbox's muted street map lies under the same circles. Nothing else changes.

## The token

`PANEL_MAPBOX_TOKEN` in the panel (`ADMIN_MAPBOX_TOKEN` in `.env.production`). It is sent to the browser, so it is a
token of its own (in production never the shop's) and never a secret one: start-up refuses an `sk.` token.

1. Sign in to Mapbox and open the [Access Tokens page](https://console.mapbox.com/account/access-tokens/).
2. Create a new token. Keep only the public scopes. The account's default token does not do: it takes no URL limit.
3. Under URL restrictions add the panel's host, for example `admin.example.com`. A host without a protocol also allows
   its subdomains. A local panel is another host: see below.
4. Put the token in `ADMIN_MAPBOX_TOKEN` and restart the panel.
5. In the account settings set a usage alert for map loads. Mapbox has no spending cap, and an alert stops nothing: to
   stop at once, empty the variable and restart the panel, or delete the token.

### On a developer's computer and in the pilot

`pnpm dev:admin` without `PANEL_MAPBOX_TOKEN` takes the shop's public token (`MAPBOX_MAP_TOKEN` of `apps/web`), never its search
token (`apps/admin/src/server/shop-map-token.ts`). A token limited to the shop's address must also allow
`http://admin.localhost:3002` in Mapbox, or the tiles answer 403 and the plain map shows with a notice. Only for a
token used on a developer's computer: take `localhost` addresses off a token before a released shop uses it. `pnpm start` and
production never take it: there the panel needs its own token.

One opened map page is one map load, for up to 12 hours; moving, zooming and changing the level are free, a change between
light and dark is another load. Loads count toward the same allowance as the shop's.

## A Market whose switch is off has no token

`sellerMap.mapboxEnabled` of the Market keeps the page on the plain map, but the panel's proxy does not read Market
settings: the page may still _reach_ Mapbox while the token is set. Leave the token empty for a panel whose Market has it off.

## What Mapbox receives (tell the admins)

The IP address, the browser, the area and zoom in view, and a random id that Mapbox keeps in the browser. It may keep map tiles in the
browser's cache. It never receives a seller, a figure, a postcode, a search text or a session of ours: the circles are
drawn by our page over the picture.

## The security policy of the page

- `connect-src` holds `api.mapbox.com` and `events.mapbox.com` only for the exact page and for the worker file, and only
  with a valid token (`src/server/seller-map-config.ts`, `src/server/security-headers.ts`). No Mapbox host for script, style or image.
- The library is Mapbox's CSP build. Its worker is copied from the installed package into `public/vendor/` at every start
  (`scripts/copy-map-worker.mjs`), so an update needs no second step.
- The policy belongs to the document: every link to and from the page is a full page load. The bell and sign-out ask
  `onSellerMap()` (`src/seller-map/leave-map.tsx`). New code that opens a page with the router from the shell must do the same.

## Before a release

- [ ] The token is limited to the panel's host, and the usage alert is on.
- [ ] The owner has approved the look of the real street map (city view; and the Coverage view, whose colours lie over it).
- [ ] One try in Safari, light and dark. If the map stays empty there and the console names `blob:` images, add `img-src blob:`
      for this page only.
- [ ] No `localhost` address is left on the tokens of the released shop and panel.
- [ ] The admins know what Mapbox receives.
- [ ] Where a Market's `mapboxEnabled` is off, its panel has no token set (the security policy opens with the token).
- [x] The council boundaries are in (`FE-20261225-seller-map-council-boundaries`, 2026-12-26).
