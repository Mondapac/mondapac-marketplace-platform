# Seller Activity tab screenshots

Builds `main.tsx` with Vite (the panel's API client replaced by `api-stub.ts`) and shoots the
Activity tab at 1280 and 375 px, light and dark, with rows and empty:

    VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright-core> node run.mjs <out folder>
