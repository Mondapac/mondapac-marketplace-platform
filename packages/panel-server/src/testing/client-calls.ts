import path from 'node:path';
import ts from 'typescript';

// Test helper of the panels' relay audits (`bff-client-calls.spec.ts` of each app). A route that the
// browser code asks for and the relay's allowlist lacks answers 404 before it reaches the API, and
// nothing but the running page shows it. Matching calls by their text missed every path that a
// constant, a builder function or a wrapper holds, so this reads the code with the compiler.

/** Stands for a part of a path that is only known at run time (an id, a slot key, a language). */
export const HOLE = '\u0001';

export interface ClientCall {
  /** The HTTP methods the call may use; more than one when the code picks it at run time. */
  readonly methods: readonly string[];
  /** The path as the code builds it, without its query, with `HOLE` for each run-time part. */
  readonly target: string;
  /** `file:line` of the call, from the app's `src`. */
  readonly where: string;
}

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const MAX_DEPTH = 12;
/** `module/...`: a relay path, not a page address (`/content/...`) or a word. */
const API_PATH = /^[a-z][a-z-]*\/[^/]/u;
type Env = ReadonlyMap<ts.Symbol, readonly string[]>;

/**
 * Every call of a panel's browser code that names a method and a relay path: `call('PUT', path)`,
 * whatever the function is called. Constants, path builders of other files, choices between two
 * paths, unions of verbs, tables of path parts and the arguments given to a wrapper are followed.
 * `unresolved` holds the calls whose path is not known here (it comes in a component's props).
 */
export function clientCalls(app: string): {
  readonly calls: readonly ClientCall[];
  readonly unresolved: readonly string[];
} {
  const src = path.join(app, 'src') + path.sep;
  const parsed = ts.getParsedCommandLineOfConfigFile(
    path.join(app, 'tsconfig.json'),
    { incremental: false },
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined },
  );
  if (parsed === undefined) throw new Error(`no tsconfig.json in ${app}`);
  const files = new Set(
    parsed.fileNames
      .map((file) => path.normalize(file))
      .filter(
        (file) =>
          file.startsWith(src) &&
          !/\.(spec|test)\./u.test(file) &&
          !file.startsWith(path.join(src, 'server') + path.sep) &&
          !file.startsWith(path.join(src, 'test') + path.sep),
      ),
  );
  const program = ts.createProgram([...files], parsed.options);
  const checker = program.getTypeChecker();

  /** The string literals a type allows, or null when it is any other string. */
  const literalsOf = (node: ts.Node): string[] | null => {
    const type = checker.getTypeAtLocation(node);
    const parts = (type.isUnion() ? type.types : [type]).filter(
      (part) => (part.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) === 0,
    );
    return parts.length > 0 && parts.every((part) => part.isStringLiteral())
      ? parts.map((part) => part.value)
      : null;
  };
  const symbolOf = (node: ts.Node): ts.Symbol | undefined => {
    const symbol = checker.getSymbolAtLocation(node);
    return symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0
      ? checker.getAliasedSymbol(symbol)
      : symbol;
  };
  const join = (left: readonly string[], right: readonly string[]) =>
    left.flatMap((a) => right.map((b) => a + b));

  /** The calls of each function of the program, to follow a parameter back to its arguments. */
  const sites = new Map<ts.Node, ts.CallExpression[]>();
  const collect = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const declaration = checker.getResolvedSignature(node)?.declaration;
      if (
        declaration !== undefined &&
        files.has(path.normalize(declaration.getSourceFile().fileName))
      ) {
        const known = sites.get(declaration);
        if (known === undefined) sites.set(declaration, [node]);
        else known.push(node);
      }
    }
    ts.forEachChild(node, collect);
  };

  /** Where each property name is given a value: object literals and component attributes. */
  const givers = new Map<string, (ts.PropertyAssignment | ts.JsxAttribute)[]>();
  const index = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) || ts.isJsxAttribute(node)) {
      const name = node.name.getText();
      const known = givers.get(name);
      if (known === undefined) givers.set(name, [node]);
      else known.push(node);
    }
    ts.forEachChild(node, index);
  };

  /** Every value the code gives a declared property: a component's prop, a field of a type. */
  const given = new Map<ts.Symbol, ts.Expression[]>();
  const valuesGiven = (property: ts.Symbol): ts.Expression[] => {
    const known = given.get(property);
    if (known !== undefined) return known;
    const declaration = property.declarations?.[0];
    const values = (givers.get(property.name) ?? []).flatMap((giver) => {
      const holder = checker.getContextualType(giver.parent);
      const parts = holder?.isUnion() === true ? holder.types : holder ? [holder] : [];
      if (
        declaration === undefined ||
        !parts.some((part) => part.getProperty(property.name)?.declarations?.[0] === declaration)
      ) {
        return [];
      }
      if (ts.isPropertyAssignment(giver)) return [giver.initializer];
      const value = giver.initializer;
      if (value === undefined) return [];
      if (ts.isStringLiteral(value)) return [value];
      return ts.isJsxExpression(value) && value.expression !== undefined ? [value.expression] : [];
    });
    given.set(property, values);
    return values;
  };

  /** The property a name reads: `spec.path`, or a prop taken apart in the parameter list. */
  const propertyOf = (symbol: ts.Symbol | undefined): ts.Symbol | undefined => {
    const declaration = symbol?.declarations?.[0];
    if (declaration === undefined) return undefined;
    if (ts.isPropertySignature(declaration)) return symbol;
    if (!ts.isBindingElement(declaration)) return undefined;
    const name = (declaration.propertyName ?? declaration.name).getText();
    return checker.getTypeAtLocation(declaration.parent).getProperty(name);
  };

  /** What a call gives each parameter of the function, as far as it is known. */
  function bind(
    declaration: ts.SignatureDeclaration,
    call: ts.CallExpression,
    env: Env,
    depth: number,
  ): Env {
    const given = new Map<ts.Symbol, readonly string[]>();
    declaration.parameters.forEach((parameter, index) => {
      const symbol = checker.getSymbolAtLocation(parameter.name);
      const argument = call.arguments[index] ?? parameter.initializer;
      if (symbol === undefined || argument === undefined) return;
      const value = resolve(argument, env, depth + 1);
      if (value !== null) given.set(symbol, value);
    });
    return given;
  }

  function returnsOf(fn: ts.SignatureDeclaration): ts.Expression[] {
    const body = (fn as ts.FunctionLikeDeclaration).body;
    if (body === undefined) return [];
    if (!ts.isBlock(body)) return [body];
    const found: ts.Expression[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isReturnStatement(node) && node.expression !== undefined) found.push(node.expression);
      if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
    };
    ts.forEachChild(body, visit);
    return found;
  }

  /** What is known of an expression outside any call, kept: the same constant is asked often. */
  const settled = new Map<ts.Expression, readonly string[]>();
  function resolve(node: ts.Expression, env: Env, depth: number): readonly string[] | null {
    if (env.size > 0) return read(node, env, depth);
    const known = settled.get(node);
    if (known !== undefined) return known;
    const value = read(node, env, depth);
    if (value === null) return null;
    const unique = [...new Set(value)];
    settled.set(node, unique);
    return unique;
  }

  function read(node: ts.Expression, env: Env, depth: number): readonly string[] | null {
    if (depth > MAX_DEPTH) return null;
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node)
    ) {
      return resolve(node.expression, env, depth);
    }
    if (ts.isTemplateExpression(node)) {
      return node.templateSpans.reduce<readonly string[]>(
        (sofar, span) =>
          join(join(sofar, resolve(span.expression, env, depth + 1) ?? [HOLE]), [
            span.literal.text,
          ]),
        [node.head.text],
      );
    }
    if (ts.isConditionalExpression(node)) {
      const yes = resolve(node.whenTrue, env, depth + 1);
      const no = resolve(node.whenFalse, env, depth + 1);
      return yes === null && no === null ? null : [...(yes ?? [HOLE]), ...(no ?? [HOLE])];
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = resolve(node.left, env, depth + 1);
      const right = resolve(node.right, env, depth + 1);
      return left === null && right === null ? null : join(left ?? [HOLE], right ?? [HOLE]);
    }
    if (ts.isCallExpression(node)) {
      if (node.expression.getText() === 'encodeURIComponent' && node.arguments[0] !== undefined) {
        return resolve(node.arguments[0], env, depth + 1);
      }
      const declaration = checker.getResolvedSignature(node)?.declaration;
      if (declaration === undefined || ts.isJSDocSignature(declaration)) return null;
      const property = propertyOf(symbolOf(node.expression));
      if (property !== undefined) {
        // A function held by a property (`spec.path(id)`): each one the code puts there.
        const built = valuesGiven(property)
          .filter((value) => ts.isArrowFunction(value) || ts.isFunctionExpression(value))
          .flatMap((value) =>
            returnsOf(value).flatMap(
              (entry) => resolve(entry, bind(value, node, env, depth), depth + 1) ?? [],
            ),
          );
        return built.length === 0 ? null : built;
      }
      const inner = bind(declaration, node, env, depth);
      const values = returnsOf(declaration).map((entry) => resolve(entry, inner, depth + 1));
      const known = values.filter((value) => value !== null).flat();
      return known.length === 0 ? null : known;
    }
    if (ts.isElementAccessExpression(node)) {
      // A table of path parts (`PART[kind]`): any of its values.
      const table = symbolOf(node.expression)?.valueDeclaration;
      const entries =
        table !== undefined && ts.isVariableDeclaration(table) ? table.initializer : undefined;
      if (entries !== undefined && ts.isObjectLiteralExpression(entries)) {
        const values = entries.properties.flatMap((entry) =>
          ts.isPropertyAssignment(entry) ? (resolve(entry.initializer, env, depth + 1) ?? []) : [],
        );
        if (values.length > 0) return values;
      }
      return literalsOf(node);
    }
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
      const symbol = symbolOf(node);
      const given = symbol === undefined ? undefined : env.get(symbol);
      if (given !== undefined) return given;
      const literals = literalsOf(node);
      if (literals !== null) return literals;
      const declaration = symbol?.valueDeclaration;
      if (declaration === undefined) return null;
      if (
        (ts.isVariableDeclaration(declaration) || ts.isPropertyAssignment(declaration)) &&
        declaration.initializer !== undefined
      ) {
        return resolve(declaration.initializer, env, depth + 1);
      }
      if (ts.isParameter(declaration) && symbol !== undefined) {
        const owner = declaration.parent;
        const values = (sites.get(owner) ?? []).flatMap(
          (call) => bind(owner, call, new Map(), depth + 1).get(symbol) ?? [],
        );
        return values.length === 0 ? null : [...new Set(values)];
      }
      const property = propertyOf(symbol);
      if (property === undefined) return null;
      const values = valuesGiven(property).flatMap(
        (value) => resolve(value, new Map(), depth + 1) ?? [],
      );
      return values.length === 0 ? null : [...new Set(values)];
    }
    return literalsOf(node);
  }

  /** The function whose parameter an expression is, when it is one. */
  const ownerOf = (node: ts.Expression): ts.SignatureDeclaration | undefined => {
    const declaration = ts.isIdentifier(node) ? symbolOf(node)?.valueDeclaration : undefined;
    return declaration !== undefined && ts.isParameter(declaration)
      ? declaration.parent
      : undefined;
  };

  const sources = [...files].flatMap((file) => program.getSourceFile(file) ?? []);
  sources.forEach(collect);
  sources.forEach(index);

  const calls: ClientCall[] = [];
  const unresolved: string[] = [];
  for (const source of sources) {
    const at = (node: ts.Node) =>
      `${path.relative(src, source.fileName)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
    const visit = (node: ts.Node): void => {
      ts.forEachChild(node, visit);
      if (!ts.isCallExpression(node)) return;
      node.arguments.forEach((argument, index) => {
        const next = node.arguments[index + 1];
        if (next === undefined) return;
        const type = checker.getTypeAtLocation(next);
        if (
          !(type.isUnion() ? type.types : [type]).some(
            (part) => part.flags & ts.TypeFlags.StringLike,
          )
        )
          return;
        const declared = literalsOf(argument);
        if (declared === null || !declared.every((value) => METHODS.has(value))) return;
        // A wrapper that takes the method too: each of its calls on its own, method with path.
        const owner = ownerOf(argument);
        const wrapped = owner === undefined ? [] : (sites.get(owner) ?? []);
        const envs: readonly Env[] =
          owner === undefined || wrapped.length === 0
            ? [new Map()]
            : wrapped.map((call) => bind(owner, call, new Map(), 0));
        const found = envs.flatMap((env) => {
          const methods = resolve(argument, env, 0) ?? declared;
          return (
            (resolve(next, env, 0) ?? [])
              .map((value) => value.split(/[?&]/u)[0] ?? '')
              // `${id ?? ''}`: the empty stand-in of a part that is there when the call is made.
              .map((target) => target.replace(/\/(?=\/|$)/gu, `/${HOLE}`))
              .filter((target) => API_PATH.test(target))
              .map((target) => ({ methods, target, where: at(node) }))
          );
        });
        calls.push(...found);
        // A word that is not a path is the argument of a wrapper, followed where it is used.
        if (found.length === 0 && resolve(next, new Map(), 0) === null) {
          unresolved.push(`${at(node)} ${next.getText()}`);
        }
      });
    };
    visit(source);
  }
  return { calls, unresolved };
}

/** Values for a run-time part of a path: an id, a page or slot key, a language, a number, a plan. */
const SAMPLES = ['0190a000-0000-7000-8000-000000000001', 'main', 'home', 'fa', '1', 'starter'];

/** Every way to fill the run-time parts of a path with the sample values. */
export function filled(target: string): readonly string[] {
  return target.includes(HOLE)
    ? SAMPLES.flatMap((sample) => filled(target.replace(HOLE, sample)))
    : [target];
}
