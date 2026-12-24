# Seller dashboard screenshots (not part of CI)

Renders the real `SellerDashboard` with fixture data (every card, a withheld net earnings figure,
one day of data, and no sales) at 375, 768 and 1280 px in light and dark. The panel shell is
drawn only in the `-menu` views (`&menu=1`), where the open menu takes its width from the cards. Run from `apps/seller`:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright package folder> \
      node test/dashboard-shots/run.mjs <out-dir>

Phase 2 cards: scenarios `p2-thin`, `p2-failed` (admin) and `goal-none`, `goal-failed`, `goal-read-only`, the goal dialog (seller); `SHOTS_ONLY=<view names>` takes only those views.

Drill-down: `seller-dashboard-drill-focus` (keyboard focus on the Paid orders card link).
