# test/fixtures/market-map

The map index of the synthetic `ZZ` Market, built like the real ones in `config/market-map/`
(ADR-0074). `apps/api/test/market-map.spec.ts` fails when it is out of date:

```
node scripts/market-map/build-market-map.mjs ZZ --config test/fixtures --public <a temporary folder>
```
