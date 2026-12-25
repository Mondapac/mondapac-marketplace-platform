import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ListedDeclaration } from '../authz/use-case-discovery';
import { readList } from '../authz/use-case-discovery';

// Drafting before approval (ADR-0071 decision 2, point 4): the use cases it opens to a waiting
// seller are a second checked-in list, drafting-use-cases.json. This reads the sources, so a use
// case that starts to ask the contract, or stops asking it, fails here and a review sees it. What
// each of them answers in every state of the seller is, for sellers, in
// src/modules/sellers/application/drafting/drafting-eligibility.spec.ts, and for another module in a
// spec of its own.

const SRC = path.resolve(__dirname, '../../src');
const LIST = readList<{
  readonly asksTheContract: readonly string[];
  readonly readsItsOwnState: readonly string[];
}>(path.join(__dirname, 'drafting-use-cases.json'));
const DECLARATIONS = readList<readonly ListedDeclaration[]>(
  path.join(__dirname, 'access-declarations.json'),
);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [full] : [];
  });
}
const files = sources(path.join(SRC, 'modules')).map((file) => ({
  file: path.relative(SRC, file).split(path.sep).join('/'),
  text: readFileSync(file, 'utf8'),
}));

/**
 * A call of the contract: inside sellers its function, elsewhere the facade's method. Another module
 * asks through its own port, whose method has the same name, `draftingEligibility`: the match is then
 * the use case that asks. The adapter behind the port is in `infrastructure/` and is not counted.
 */
const ASKS = /\bdraftingStandingOf\(|\.draftingEligibility\(/;
/** The contract itself and the facade that carries it. */
const HOME = [
  'modules/sellers/application/drafting/drafting-eligibility.ts',
  'modules/sellers/presentation/sellers.facade.ts',
];
const nameOf = (file: string) =>
  file.replace(/^modules\/([^/]+)\/application\/use-cases\/([^/]+)\.use-case\.ts$/, '$1.$2');

describe('the use cases drafting before approval opens', () => {
  it('are exactly the files that ask the contract', () => {
    const asking = files
      .filter(
        ({ file, text }) =>
          !HOME.includes(file) &&
          !/^modules\/[^/]+\/infrastructure\//.test(file) &&
          ASKS.test(text),
      )
      .map(({ file }) => nameOf(file));
    expect(asking.sort()).toEqual([...LIST.asksTheContract].sort());
  });

  it('are listed for every module whose adapter carries the question to the facade', () => {
    const modulesAsking = files
      .filter(({ file, text }) => /^modules\/[^/]+\/infrastructure\//.test(file) && ASKS.test(text))
      .map(({ file }) => file.split('/')[1]!);
    expect(modulesAsking).toContain('catalog');
    for (const module of modulesAsking) {
      expect(LIST.asksTheContract.some((name) => name.startsWith(`${module}.`))).toBe(true);
    }
  });

  it('let a seller that is not approved through the gate, and only then decide', () => {
    for (const name of [...LIST.asksTheContract, ...LIST.readsItsOwnState]) {
      expect(DECLARATIONS.find((entry) => entry.name === name)).toMatchObject({
        name,
        whenSellerNotApproved: 'allow',
      });
    }
  });

  it("keep identity's enrolment outside: identity never asks sellers (ADR-0022 decision 3)", () => {
    const identity = files.filter(({ file }) => file.startsWith('modules/identity/'));
    expect(identity.length).toBeGreaterThan(20);
    expect(identity.filter(({ text }) => ASKS.test(text))).toEqual([]);
  });

  it('never feed the may-sell contract', () => {
    const maySell = files.filter(({ file }) => /selling-eligibility/.test(file));
    expect(maySell.length).toBeGreaterThan(1);
    expect(maySell.filter(({ text }) => /drafting/i.test(text))).toEqual([]);
  });
});
