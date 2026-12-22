# Buyer assistant stage 4, service card screenshots (not part of CI)

Renders the delivery area, rating, offers and order status cards from mock data inside the opened
widget panel, at 1280, 768 and 375 px, left to right and right to left. Run from `apps/web`:

    VITE_PATH=<vite package folder> [CHROME_PATH=...] node test/assistant-service-shots/run.mjs <out-dir>
