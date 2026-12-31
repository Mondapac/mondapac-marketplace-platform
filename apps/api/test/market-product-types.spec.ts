import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const DIRECTORY = path.join(__dirname, '../../../config/markets');

// ADR-0085: every seller may use every product type of the Market, because these two only describe the
// form of a product. An admin cannot narrow the types of one seller yet. A type that not every seller may
// use needs that control first (sellers slice 14, FE-20261231-allowed-product-types-per-seller).
describe('the product types of the Market files (ADR-0085)', () => {
  const files = readdirSync(DIRECTORY).filter((file) => /^[A-Z][A-Z0-9_]*\.json$/.test(file));

  it.each(files)('%s lists only simple and configurable', (file) => {
    const market = JSON.parse(readFileSync(path.join(DIRECTORY, file), 'utf8')) as {
      catalog: { productTypes: string[] };
    };
    expect(market.catalog.productTypes.length).toBeGreaterThan(0);
    expect(
      market.catalog.productTypes.filter((type) => !['simple', 'configurable'].includes(type)),
    ).toEqual([]);
  });
});
