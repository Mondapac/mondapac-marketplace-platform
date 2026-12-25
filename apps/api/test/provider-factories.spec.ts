import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

// Nest gives a provider factory its `inject` tokens by position, and TypeScript does not compare
// the two lists. One extra or misplaced parameter hands every later one the wrong object, and the
// API still starts (PR 2283, storefront facade). This reads every provider factory of the API.
// Not seen here: two constant tokens swapped (`CLOCK`, `ID_GENERATOR`), a list with a spread, and a
// factory written elsewhere. A class injected as its port: give the port its own token.

const SOURCE = join(__dirname, '../src');
/** A class used as its own token, for example `ViewLivePopup`; constants (`CLOCK`) say no type. */
const CLASS_TOKEN = /^[A-Z][A-Za-z0-9]*[a-z][A-Za-z0-9]*$/;

function factoriesOf(file: string, text: string): { checked: number; problems: string[] } {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const problems: string[] = [];
  let checked = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) check(node);
    ts.forEachChild(node, visit);
  };
  const check = (provider: ts.ObjectLiteralExpression): void => {
    const property = (name: string) =>
      provider.properties.find((entry) => entry.name?.getText(source) === name);
    const useFactory = property('useFactory');
    const factory =
      useFactory && ts.isPropertyAssignment(useFactory) ? useFactory.initializer : useFactory;
    if (
      factory === undefined ||
      !(
        ts.isArrowFunction(factory) ||
        ts.isFunctionExpression(factory) ||
        ts.isMethodDeclaration(factory)
      )
    ) {
      return;
    }
    checked += 1;
    const line = source.getLineAndCharacterOfPosition(provider.getStart(source)).line + 1;
    const report = (problem: string) => problems.push(`${file}:${line} ${problem}`);
    const parameters = factory.parameters.filter((entry) => entry.dotDotDotToken === undefined);
    for (const parameter of parameters) {
      if (parameter.type === undefined) report(`${parameter.name.getText(source)} has no type`);
    }
    const inject = property('inject');
    const list = inject && ts.isPropertyAssignment(inject) ? inject.initializer : undefined;
    if (list === undefined) {
      if (parameters.length > 0) report('has parameters and no inject list');
      return;
    }
    // A list built elsewhere or with a spread cannot be compared by position here.
    if (!ts.isArrayLiteralExpression(list) || list.elements.some(ts.isSpreadElement)) return;
    if (
      list.elements.length < parameters.length ||
      (list.elements.length > parameters.length && parameters.length === factory.parameters.length)
    ) {
      report(`injects ${list.elements.length} for ${parameters.length} parameters`);
    }
    parameters.forEach((parameter, index) => {
      const token = list.elements[index]?.getText(source) ?? '';
      const type = parameter.type;
      if (!CLASS_TOKEN.test(token) || type === undefined || !ts.isTypeReferenceNode(type)) return;
      const name = type.typeName.getText(source);
      if (name !== token) report(`gives ${token} to ${parameter.getText(source)}`);
    });
  };
  visit(source);
  return { checked, problems };
}

const provider = (inject: string, parameters: string) =>
  `const p = { provide: X, inject: [${inject}], useFactory: (${parameters}) => make() };`;

describe('provider factories', () => {
  it('take their inject list position by position', () => {
    const files = readdirSync(SOURCE, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !file.endsWith('spec.ts'))
      .map((file) => join(SOURCE, file));
    let checked = 0;
    const problems: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      if (!text.includes('useFactory')) continue;
      const found = factoriesOf(relative(SOURCE, file), text);
      checked += found.checked;
      problems.push(...found.problems);
    }
    expect(problems).toEqual([]);
    // Not an empty pass: the API has well over a thousand of them.
    expect(checked).toBeGreaterThan(1000);
  });

  it.each([
    ['a parameter too many', provider('A1a, B1b', 'a: A1a, B1b, b: B1b'), 2],
    ['an inject entry too many', provider('A1a, B1b', 'a: A1a'), 1],
    ['two in the other order', provider('A1a, B1b', 'b: B1b, a: A1a'), 2],
  ])('finds %s', (_name, text, count) => {
    expect(factoriesOf('x.ts', text).problems).toHaveLength(count);
  });

  it('accepts a constant token and a rest parameter', () => {
    const text = provider('CLOCK, A1a, B1b', 'clock: Clock, ...rest: unknown[]');
    expect(factoriesOf('x.ts', text).problems).toEqual([]);
  });
});
