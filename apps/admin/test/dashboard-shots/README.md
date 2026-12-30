# Admin dashboard and Analytics screenshots (not part of CI)

Renders the real `AdminDashboard` and the Analytics pages with fixture data inside the real panel shell,
in light and dark, at the widths named in `run.mjs` (1440, 1280, 1024, 768 and 390 px). Run from
`apps/admin`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/dashboard-shots/run.mjs <out-dir>

- `SHOTS_ONLY=<view names>` takes only those views (comma separated); `SHOTS_ELEMENT=<selector>` captures
  one element instead of the page.
- The dashboard is the page without `?page=`. Its scenarios (`?s=`): `full`, `thin`, `empty`,
  `tile-failed`, `all-failed`, `loading`, `partial` (one part of net revenue is not recorded), `na-busy`, `na-added` and `na-clear`
  (Needs action), `custom`, `custom-bad`, and one per set of keys: `viewer`, `orders-only`, `money-only`,
  `products-only`, `added-only`, `no-card`. The added cards below: `added-early`, `added-failed`, `added-long`. Each gets what the API would answer a session with those keys.
- Finance adds the states of net revenue: `net-too-early`, `net-history`, `net-not-ready` and `partial`,
  and of Mondapac's GST under it: `gst-waiting`, `gst-unregistered` and `gst-failed`.
- Analytics > Sellers adds `sign-ups-few` (fewer sign-ups than a share or a time needs).
- Analytics > Marketing: `full` is phase 0 (nothing Mondapac pays for is on), `mk-all` everything on,
  `mk-points` and `mk-points-few` rewards taken with points,
  `mk-preparing` older orders still being read, `mk-empty`, `mk-held-back` (sales by campaign link), `mk-ref-few`, `mk-ref-one`, `mk-ref-failed` (referrals: few, one half off, one half failed), `mk-pp-held`, `mk-pp-closed`, `mk-pp-owed-held`, `mk-pp-few`, `mk-pp-closed-few`, `mk-pp-failed` (the points program), and the shared `p2-thin`, `p2-failed`, `loading`.
- The run prints whether a page scrolls sideways and any headline figure on two lines; both must be none.
- Drill-down: `analytics-orders-drill-focus` (keyboard focus on a status link), `dashboard-drill-hover`
  (a pointer on a day of the revenue chart) and `dashboard-drill-tap` (the first tap on a phone); the
  pointer views are viewport captures.
