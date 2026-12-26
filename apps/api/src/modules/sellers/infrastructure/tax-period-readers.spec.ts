import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// A period an admin corrected stays in the table, marked as replaced (ADR-0073 decision 2.7). A read
// that forgets the mark finds two answers for one moment, so every read has to name the column.

describe('reads of sellers.tax_registration_periods', () => {
  const reads = readdirSync(__dirname, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
    .flatMap((file) =>
      readFileSync(join(__dirname, file), 'utf8')
        .split(/sellersTaxRegistrationPeriod\s*\.(?=find|count|aggregate|groupBy)/)
        .slice(1)
        .map((call) => ({ file, names: call.slice(0, call.indexOf(';')).includes('replacedAt') })),
    );

  it('say what they do with a replaced period', () => {
    expect(reads.length).toBeGreaterThanOrEqual(3);
    expect(reads.filter(({ names }) => !names)).toEqual([]);
  });
});
