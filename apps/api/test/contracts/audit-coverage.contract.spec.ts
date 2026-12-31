import { existsSync } from 'node:fs';
import path from 'node:path';
import { auditCoverage, type UseCaseCoverage } from '../authz/audit-coverage';
import { readList } from '../authz/use-case-discovery';

// Every use case that a person runs and that changes something writes an audit row, or stands on
// the checked-in list audit-coverage.json with the reason why not (Audit log upgrade, PR 4.1;
// docs/design/domain/platform-audit.md 5.1). A new use case that changes something and writes no
// row fails here. Write the row; put it on the list only when one of the reasons there is true.
// Money, access and personal data always get a row. A reason that says "not yet" names its item in
// docs/future-enhancements under `later`.

interface Exempt {
  readonly reason: string;
  /** The item of the register that adds the rows. */
  readonly later?: string;
  readonly useCases: readonly string[];
}

const SOURCE_ROOT = path.resolve(__dirname, '../../src');
const FIXTURE = path.resolve(__dirname, '../authz/fixtures/audit');
const ITEMS = path.resolve(__dirname, '../../../../docs/future-enhancements/items');
const EXEMPT = readList<readonly Exempt[]>(path.join(__dirname, 'audit-coverage.json'));

// One TypeScript program over the source tree, and one walk per use case: under a minute here.
const TIMEOUT_MS = 240_000;

/** The use cases that change something without a row. */
const silent = (coverage: readonly UseCaseCoverage[]): string[] =>
  coverage
    .filter(({ changes, audits }) => changes && !audits)
    .map(({ name }) => name)
    .sort();

describe('audit coverage of the use cases', () => {
  it(
    'every use case that changes something writes an audit row, or is on the list',
    () => {
      const coverage = auditCoverage(SOURCE_ROOT);
      const listed = EXEMPT.flatMap(({ useCases }) => useCases);
      const found = silent(coverage);

      // Neither side may be empty because the walk stopped seeing the code.
      expect(coverage.length).toBeGreaterThan(2_000);
      expect(coverage.filter(({ audits }) => audits).length).toBeGreaterThan(750);

      expect({
        // Changes something, writes no audit row and is not on the list.
        withoutRow: found.filter((name) => !listed.includes(name)),
        // On the list, but it writes a row now, changes nothing or is gone: take it off.
        stale: listed.filter((name) => !found.includes(name)),
      }).toEqual({ withoutRow: [], stale: [] });
    },
    TIMEOUT_MS,
  );

  it('the list names each use case once, sorted, under a reason, and the item of what comes later', () => {
    const all = EXEMPT.flatMap(({ useCases }) => useCases);
    expect(all.filter((name, index) => all.indexOf(name) !== index)).toEqual([]);
    for (const { reason, later, useCases } of EXEMPT) {
      expect(reason.length).toBeGreaterThan(40);
      expect(useCases.length).toBeGreaterThan(0);
      expect(useCases).toEqual([...useCases].sort());
      if (later !== undefined) expect(existsSync(path.join(ITEMS, `${later}.json`))).toBe(true);
    }
  });

  it(
    'follows helpers, private methods, bound ports and system use cases, and is not fooled by a row that is not its own',
    () => {
      const coverage = auditCoverage(FIXTURE);
      expect(
        Object.fromEntries(
          coverage.map(({ name, changes, audits }) => [name, { changes, audits }]),
        ),
      ).toEqual({
        'alpha.audits-behind-a-port': { changes: true, audits: true },
        'alpha.audits-in-a-helper': { changes: true, audits: true },
        'alpha.audits-in-a-private-method': { changes: true, audits: true },
        'alpha.changes-in-a-private-method': { changes: true, audits: false },
        'alpha.changes-silently': { changes: true, audits: false },
        'alpha.reads-only': { changes: false, audits: false },
        'alpha.runs-a-system-use-case': { changes: true, audits: true },
        'beta.changes-with-anothers-row': { changes: true, audits: false },
        'beta.changes-with-anothers-stamps': { changes: true, audits: false },
        'beta.changes-with-unwired-memos': { changes: true, audits: false },
      });
    },
    TIMEOUT_MS,
  );
});
