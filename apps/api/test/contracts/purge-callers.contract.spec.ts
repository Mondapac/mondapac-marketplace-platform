import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// The erasures `sellers` asks of other modules cannot be undone, and neither module can tell alone
// whether the application was purged (sellers design 8.4; seller sign-up PR 0.6b, Hassan). These checks
// read the sources, so a second caller fails here and the review sees it.

const MODULES = path.resolve(__dirname, '../../src/modules');

const callers = (pattern: RegExp) =>
  readdirSync(MODULES, { recursive: true, encoding: 'utf8' })
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
    .filter((file) => pattern.test(readFileSync(path.join(MODULES, file), 'utf8')))
    .sort();

describe('who may erase what a seller left in another module', () => {
  it('is, for the accepted terms, the handler that checks the lasting mark first', () => {
    const handler = 'sellers/application/use-cases/erase-purged-seller-acceptances.use-case.ts';
    expect(callers(/\.eraseSellerAcceptances\(/)).toEqual([handler]);
    expect(readFileSync(path.join(MODULES, handler), 'utf8')).toMatch(
      /isPurged\([\s\S]*\.eraseSellerAcceptances\(/,
    );
  });

  it('is, for the access and the keys, the adapter behind the handler that checks it', () => {
    expect(callers(/\.eraseSellerAccess\(/)).toEqual([
      'sellers/infrastructure/identity-seller-access.ts',
    ]);
    expect(callers(/\baccessEraser\.erase\(/)).toEqual([
      'sellers/application/use-cases/erase-purged-seller-access.use-case.ts',
    ]);
  });

  it('is, for the lists of its people, the same handler', () => {
    const handler = 'sellers/application/use-cases/erase-purged-seller-access.use-case.ts';
    expect(callers(/\.eraseSeller\(/)).toEqual([handler]);
    expect(readFileSync(path.join(MODULES, handler), 'utf8')).toMatch(
      /isPurged\([\s\S]*\.eraseSeller\(/,
    );
  });
});
