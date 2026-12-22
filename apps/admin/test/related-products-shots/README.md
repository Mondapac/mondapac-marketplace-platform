# Related products card screenshots (not part of CI)

A throwaway page that renders `RelatedProductsCard` with a mocked `/api/`: a list with a product
buyers do not see, an empty list, and a refused add, at 1280 and 375 px, light and dark. Run from
`apps/admin` with the vite package folder in `VITE_PATH`, playwright on `NODE_PATH` and a Chrome in
`CHROME_PATH`:

    node test/related-products-shots/run.mjs <out-dir>
