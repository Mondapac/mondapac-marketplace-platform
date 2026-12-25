// Reads which panel texts (messages/en.json) the client components of each route need. Used by
// scripts/check-panel-messages.mjs; see docs/design/panel-messages.md.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROUTE_FILE =
  /^(page|layout|template|loading|error|global-error|not-found|forbidden|unauthorized|default)\.tsx$/;
const SUFFIXES = ['', '.ts', '.tsx', '/index.ts', '/index.tsx'];
/** The names a translator goes by: `t`, `tr`, `tAll`, `translate`. */
const TRANSLATOR = /^(t|t[a-z]|t[A-Z]\w*|translate)$/;
const HOOKS_WITH_DEPS = /^use(Effect|LayoutEffect|Memo|Callback|ImperativeHandle|InsertionEffect)$/;
/**
 * `// messages: orders.status, wallet` above a read whose texts the code alone does not name, or
 * `// messages: by caller` when the files that use it name the section as a text with a dot
 * (`'categories.revisions'`), which the reading of the literals finds.
 */
const NAMED = /^\s*\/\/ messages: (by caller|[\w.-]+(?:, [\w.-]+)*)\s*$/gm;

/** A text path, or the start of several: `exact` is one path (with everything below it). */
const exact = (text) => ({ text, exact: true });
const startsWith = (text) => ({ text, exact: false });
const join = (ns, key) => (ns === '' ? key : key === '' ? ns : `${ns}.${key}`);

export function flatten(messages, prefix = '', out = new Map()) {
  for (const [key, value] of Object.entries(messages)) {
    const full = join(prefix, key);
    out.set(full, value);
    if (value !== null && typeof value === 'object' && !Array.isArray(value))
      flatten(value, full, out);
  }
  return out;
}

function resolveModule(from, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = path.resolve(path.dirname(from), specifier);
  for (const suffix of SUFFIXES) {
    const file = base + suffix;
    if (/\.tsx?$/.test(file) && existsSync(file)) return file;
  }
  return null;
}

const unwrap = (node) => {
  let inner = node;
  while (
    ts.isParenthesizedExpression(inner) ||
    ts.isAsExpression(inner) ||
    ts.isSatisfiesExpression(inner) ||
    ts.isNonNullExpression(inner)
  )
    inner = inner.expression;
  return inner;
};

export class PanelTexts {
  #files = new Map();
  #needs = new Map();
  #starting = new Map();
  /** `file:line` of a namespace the reader cannot work out. */
  problems = new Set();
  /** `file:line text` of a text or section the code or a comment names and en.json does not have. */
  unknown = new Set();
  /** Client files that read every text at once; only the Help panel may (its texts are listed). */
  wholeCatalogue = new Set();

  constructor(appDir, messages) {
    this.appDir = appDir;
    this.paths = flatten(messages);
  }

  #file(file) {
    let entry = this.#files.get(file);
    if (entry) return entry;
    const text = readFileSync(file, 'utf8');
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const first = source.statements[0];
    const client =
      first !== undefined &&
      ts.isExpressionStatement(first) &&
      ts.isStringLiteral(first.expression) &&
      first.expression.text === 'use client';
    entry = { source, client, imports: this.#imports(file, source), constants: new Map() };
    for (const statement of source.statements)
      if (ts.isVariableStatement(statement) && isConst(statement.declarationList))
        for (const declared of statement.declarationList.declarations)
          if (ts.isIdentifier(declared.name) && declared.initializer)
            entry.constants.set(declared.name.text, declared.initializer);
    this.#files.set(file, entry);
    return entry;
  }

  #imports(file, source) {
    const modules = new Set();
    const names = new Map();
    const add = (specifier) => {
      const target = resolveModule(file, specifier);
      if (target) modules.add(target);
      return target;
    };
    const visit = (node) => {
      if (ts.isImportDeclaration(node)) {
        const clause = node.importClause;
        const bindings = clause?.namedBindings;
        const named = bindings && ts.isNamedImports(bindings) ? bindings.elements : null;
        const typeOnly =
          clause?.isTypeOnly ||
          (clause && !clause.name && named?.length && named.every((item) => item.isTypeOnly));
        if (typeOnly) return;
        const target = add(node.moduleSpecifier.text);
        if (target && named)
          for (const item of named)
            names.set(item.name.text, {
              file: target,
              name: (item.propertyName ?? item.name).text,
            });
        return;
      }
      if (ts.isExportDeclaration(node)) {
        if (node.moduleSpecifier && !node.isTypeOnly) add(node.moduleSpecifier.text);
        return;
      }
      if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        ts.isStringLiteralLike(node.arguments[0])
      )
        add(node.arguments[0].text);
      ts.forEachChild(node, visit);
    };
    visit(source);
    return { modules, names };
  }

  /** The texts an expression can be, as far as the code says; null when it says nothing. */
  #strings(file, expression, depth = 0) {
    if (expression === undefined || depth > 6) return null;
    const node = unwrap(expression);
    if (ts.isStringLiteralLike(node)) return [exact(node.text)];
    const choices = choicesOf(node);
    if (choices) return this.#both(file, ...choices, depth);
    if (isComposed(node)) {
      let heads = [''];
      for (const part of partsOf(node)) {
        const values =
          typeof part === 'string' ? [exact(part)] : this.#strings(file, part, depth + 1);
        if (!values?.every((value) => value.exact))
          return heads.every((head) => head !== '') ? heads.map(startsWith) : null;
        heads = heads.flatMap((head) => values.map((value) => head + value.text));
      }
      return heads.map(exact);
    }
    if (ts.isIdentifier(node)) {
      const value = this.#valueOf(file, node);
      return value ? this.#strings(value.file, value.node, depth + 1) : null;
    }
    return null;
  }

  /** The expression a constant stands for, here or in the file it is imported from. */
  #valueOf(file, identifier) {
    const entry = this.#file(file);
    const own = this.#local(identifier) ?? entry.constants.get(identifier.text);
    if (own) return own === 'unknown' ? null : { file, node: own };
    const imported = entry.imports.names.get(identifier.text);
    const value = imported && this.#file(imported.file).constants.get(imported.name);
    return value ? { file: imported.file, node: value } : null;
  }

  /** Whether a key is put together from parts, here or in the constant it stands for. */
  #isBuilt(file, expression, depth = 0) {
    const node = unwrap(expression);
    if (isComposed(node) || isJoined(node)) return true;
    if (depth > 6) return false;
    const choices = choicesOf(node);
    if (choices) return choices.some((choice) => this.#isBuilt(file, choice, depth + 1));
    if (!ts.isIdentifier(node)) return false;
    const value = this.#valueOf(file, node);
    return value !== null && this.#isBuilt(value.file, value.node, depth + 1);
  }

  #both(file, one, other, depth) {
    const a = this.#strings(file, one, depth + 1);
    const b = this.#strings(file, other, depth + 1);
    return a && b ? [...a, ...b] : null;
  }

  /** The value of a `const` declared inside a function, 'unknown' for a parameter or `let`. */
  #local(identifier) {
    for (let scope = identifier.parent; scope && !ts.isSourceFile(scope); scope = scope.parent) {
      const found = declaredIn(scope, identifier.text);
      if (!found) continue;
      const constant =
        ts.isVariableDeclaration(found) && ts.isIdentifier(found.name) && isConst(found.parent);
      return (constant && found.initializer) || 'unknown';
    }
    return null;
  }

  /** What the code of one file needs; `client` says whether it runs with the texts sent. */
  #needsOf(file, client) {
    const cacheKey = `${client ? 'c' : 's'}:${file}`;
    const cached = this.#needs.get(cacheKey);
    if (cached) return cached;
    const needs = [];
    this.#needs.set(cacheKey, needs);
    const { source } = this.#file(file);
    const read = new Set();
    const known = new Set();
    const commented = new Set();
    for (const found of source.text.matchAll(NAMED)) {
      const { line } = source.getLineAndCharacterOfPosition(found.index + found[0].length);
      commented.add(line);
      if (found[1] === 'by caller') continue;
      for (const text of found[1].split(', '))
        if (this.paths.has(text)) needs.push(exact(text));
        else this.unknown.add(`${path.relative(this.appDir, file)}:${line + 1} ${text}`);
    }
    const noSuchText = (node, text) => {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      this.unknown.add(`${path.relative(this.appDir, file)}:${line + 1} ${text}`);
    };

    const namespacesOf = (call) => {
      if (call.arguments.length === 0) return [exact('')];
      const found = this.#strings(file, call.arguments[0]);
      if (!found) return named(call);
      read.add(unwrap(call.arguments[0]));
      return found;
    };

    /** Its texts are named by the `// messages:` comment on the line above; a problem without one. */
    const named = (node) => {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      if (!commented.has(line - 1))
        this.problems.add(`${path.relative(this.appDir, file)}:${line + 1}`);
      return [];
    };

    const add = (ns, key) => {
      if (!ns.exact) needs.push(ns);
      else if (key) needs.push({ ...key, text: join(ns.text, key.text) });
      else if (ns.text !== '') needs.push(ns);
    };

    const useOf = (reference, namespaces) => {
      known.add(reference);
      let callee = reference;
      if (ts.isPropertyAccessExpression(callee.parent) && callee.parent.expression === callee)
        callee = callee.parent;
      const call = callee.parent;
      if (ts.isCallExpression(call) && call.expression === callee) {
        const keys = this.#strings(file, call.arguments[0]);
        const literal = call.arguments[0] && unwrap(call.arguments[0]);
        if (keys && literal) read.add(literal);
        // Read without a namespace, a key that starts with an unknown part says nothing, and one
        // the code asks for with `has` may come from the API.
        const asks = callee !== reference && callee.name.text === 'has';
        if (!keys && literal && (asks || this.#isBuilt(file, literal)))
          if (namespaces.some((ns) => ns.text === '')) named(call);
        for (const ns of namespaces) for (const key of keys ?? [null]) add(ns, key);
        if (!asks && namespaces.length > 0 && namespaces.every((ns) => ns.exact))
          for (const key of (keys ?? []).filter((item) => item.exact)) {
            const whole = namespaces.map((ns) => ({ ...key, text: join(ns.text, key.text) }));
            if (whole.every((need) => this.matching(need).length === 0))
              noSuchText(call, whole[0].text);
          }
        return;
      }
      if (inDependencies(reference) || ts.isTypeQueryNode(reference.parent)) return;
      // Handed to another function or component: it may read any text below its namespace. One
      // without a namespace names whole paths, which the reading of the literals below finds.
      for (const ns of namespaces) add(ns, null);
    };

    const visitHooks = (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'useMessages'
      ) {
        const name = path.relative(this.appDir, file).split(path.sep).join('/');
        if (!/^src\/(help\/\w+-help|i18n\/added-texts)\.tsx$/.test(name))
          this.wholeCatalogue.add(name);
      }
      if (
        client &&
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'useTranslations'
      ) {
        const namespaces = namespacesOf(node);
        for (const ns of namespaces)
          if (ns.text !== '' && this.matching(ns).length === 0) noSuchText(node, ns.text);
        const declared = node.parent;
        if (ts.isVariableDeclaration(declared) && ts.isIdentifier(declared.name))
          for (const reference of referencesOf(declared)) useOf(reference, namespaces);
        else useOf(node, namespaces);
      }
      // The hook itself handed on, or under another name: the code that calls it is elsewhere.
      if (client && ts.isIdentifier(node) && node.text === 'useTranslations' && isHandedOn(node))
        named(node);
      ts.forEachChild(node, visitHooks);
    };
    visitHooks(source);

    // A translator a helper was given: its section is known to the caller only, which the needs of
    // the caller hold, unless the helper reads whole paths that start with an unknown part.
    const visitHelpers = (node) => {
      if (client && ts.isCallExpression(node) && node.arguments[0]) {
        const { asks, translator } = translatorOf(node);
        const key = unwrap(node.arguments[0]);
        if (translator && !known.has(translator) && (asks || this.#isBuilt(file, key)))
          if (!this.#strings(file, key)) named(node);
      }
      ts.forEachChild(node, visitHelpers);
    };
    visitHelpers(source);

    const visitLiterals = (node) => {
      if (ts.isTypeNode(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
        return;
      if (read.has(node)) return;
      if (!client && ts.isCallExpression(node) && isServerRead(node)) {
        for (const argument of node.arguments.slice(1)) visitLiterals(argument);
        return;
      }
      const section = sectionGiven(node);
      if (section) {
        const found = this.#strings(file, section);
        if (found) needs.push(...found);
        else if (!passesSection(section)) named(section);
      }
      if (ts.isStringLiteralLike(node) && node.text.includes('.') && this.paths.has(node.text))
        needs.push(exact(node.text));
      if (isComposed(node)) {
        const found = this.#strings(file, node) ?? [];
        for (const value of found)
          if (value.text.includes('.') && this.matching(value).length > 0) needs.push(value);
      }
      ts.forEachChild(node, visitLiterals);
    };
    visitLiterals(source);
    return needs;
  }

  /** The paths a need stands for. */
  matching(need) {
    if (need.exact) return this.paths.has(need.text) ? [need.text] : [];
    let found = this.#starting.get(need.text);
    if (!found) {
      found = [...this.paths.keys()].filter((key) => key.startsWith(need.text));
      this.#starting.set(need.text, found);
    }
    return found;
  }

  /** Every need of a route file: path of the text, and the file that needs it. */
  route(entry) {
    return this.#reach([[entry, this.#file(entry).client]]);
  }

  #reach(queue) {
    const seen = new Set();
    const needs = new Map();
    for (let next = queue.pop(); next; next = queue.pop()) {
      const [file, client] = next;
      const key = `${client}:${file}`;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const need of this.#needsOf(file, client))
        for (const found of this.matching(need)) if (!needs.has(found)) needs.set(found, file);
      for (const target of this.#file(file).imports.modules)
        queue.push([target, client || this.#file(target).client]);
    }
    return needs;
  }

  routeFiles(dir = path.join(this.appDir, 'app')) {
    return readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) return this.routeFiles(full);
      return ROUTE_FILE.test(item.name) ? [full] : [];
    });
  }
}

const isConst = (list) => (list.flags & ts.NodeFlags.Const) !== 0;

/** The two values of `a ? b : c`, `a ?? b` or `a || b`; null for anything else. */
const choicesOf = (node) => {
  if (ts.isConditionalExpression(node)) return [node.whenTrue, node.whenFalse];
  const either =
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
      node.operatorToken.kind === ts.SyntaxKind.BarBarToken);
  return either ? [node.left, node.right] : null;
};

const isSum = (node) =>
  ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;
/** `` `status.${status}` `` or `'status.' + status`. */
const isComposed = (node) => ts.isTemplateExpression(node) || isSum(node);
/** The pieces of a composed text in order: texts and expressions. */
const partsOf = (node) =>
  isSum(node)
    ? [node.left, node.right]
    : [node.head.text, ...node.templateSpans.flatMap((s) => [s.expression, s.literal.text])];
/** `[section, 'title'].join('.')` and `section.concat('.title')`. */
const isJoined = (node) =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  /^(join|concat)$/.test(node.expression.name.text);

const SECTION_NAME = /^(ns|listNs)$/;
/** The value of `{ ns: 'discounts' }` or `ns="discounts"`: a section for the component that reads it. */
const sectionGiven = (node) => {
  if (ts.isShorthandPropertyAssignment(node))
    return SECTION_NAME.test(node.name.text) ? node.name : null;
  if (!ts.isPropertyAssignment(node) && !ts.isJsxAttribute(node)) return null;
  if (!SECTION_NAME.test(node.name.getText()) || !node.initializer) return null;
  return ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
};
/** A section passed on under the same name (`ns: listNs`, `` `${kind.ns}.list` ``): it is read above. */
const passesSection = (expression) => {
  const node = unwrap(expression);
  if (isComposed(node))
    return partsOf(node).some((part) => typeof part !== 'string' && passesSection(part));
  const name = ts.isPropertyAccessExpression(node) ? node.name : node;
  return ts.isIdentifier(name) && SECTION_NAME.test(name.text);
};

const isHandedOn = (hook) => {
  const { parent } = hook;
  if (ts.isImportSpecifier(parent)) return parent.propertyName === hook;
  return (
    !(ts.isCallExpression(parent) && parent.expression === hook) && !ts.isTypeQueryNode(parent)
  );
};

/** The `t` of `t(...)`, `t.has(...)` or `ctx.t(...)`, by its name; null for any other call. */
const translatorOf = ({ expression }) => {
  const asks = ts.isPropertyAccessExpression(expression) && expression.name.text === 'has';
  let callee = asks ? expression.expression : expression;
  if (ts.isPropertyAccessExpression(callee)) callee = callee.name;
  const found = ts.isIdentifier(callee) && TRANSLATOR.test(callee.text);
  return { asks, translator: found ? callee : null };
};

const isServerRead = (call) => {
  const callee = ts.isPropertyAccessExpression(call.expression)
    ? call.expression.expression
    : call.expression;
  return (
    ts.isIdentifier(callee) &&
    (/^(get|use)Translations$/.test(callee.text) || TRANSLATOR.test(callee.text))
  );
};

const inDependencies = (node) =>
  ts.isArrayLiteralExpression(node.parent) &&
  ts.isCallExpression(node.parent.parent) &&
  HOOKS_WITH_DEPS.test(node.parent.parent.expression.getText().replace(/^React\./, ''));

/** The declaration of `name` made directly by this scope, if any. */
function declaredIn(scope, name) {
  let found = null;
  const binding = (pattern, declaration) => {
    if (ts.isIdentifier(pattern)) {
      if (pattern.text === name) found ??= declaration;
    } else
      for (const element of pattern.elements)
        if (!ts.isOmittedExpression(element)) binding(element.name, element);
  };
  if (ts.isFunctionLike(scope)) for (const item of scope.parameters ?? []) binding(item.name, item);
  const statements = ts.isBlock(scope) || ts.isSourceFile(scope) ? scope.statements : [];
  for (const statement of statements) {
    if (ts.isVariableStatement(statement))
      for (const item of statement.declarationList.declarations) binding(item.name, item);
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) found ??= statement;
  }
  const loop = ts.isForOfStatement(scope) || ts.isForStatement(scope) || ts.isForInStatement(scope);
  if (loop && scope.initializer && ts.isVariableDeclarationList(scope.initializer))
    for (const item of scope.initializer.declarations) binding(item.name, item);
  return found;
}

/** Every use of a declared name, without the uses of another declaration of the same name. */
function referencesOf(declaration) {
  const name = declaration.name.text;
  const found = [];
  let scope = declaration.parent;
  while (!ts.isBlock(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
  const visit = (node) => {
    if (node !== scope) {
      const other = declaredIn(node, name);
      if (other && other !== declaration) return;
    }
    if (ts.isIdentifier(node) && node.text === name && node !== declaration.name) {
      const { parent } = node;
      const label =
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node) ||
        ts.isJsxAttribute(parent) ||
        ts.isPropertySignature(parent);
      if (!label) found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(scope);
  return found;
}

/**
 * Whether a layout sends the texts of its folder: every outermost element in the file is
 * `<RouteTexts folder="…">`; the root layout calls `textsOf('')`.
 */
export function layoutSends(file, folder) {
  const text = readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let sends = false;
  let other = false;
  const visit = (node) => {
    if (folder === '') {
      if (ts.isCallExpression(node) && node.expression.getText() === 'textsOf')
        sends ||= ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === '';
    } else if (ts.isJsxElement(node)) {
      const { tagName, attributes } = node.openingElement;
      const wraps =
        tagName.getText() === 'RouteTexts' &&
        attributes.properties.some(
          (item) =>
            ts.isJsxAttribute(item) &&
            item.name.getText() === 'folder' &&
            item.initializer?.text === folder,
        );
      sends ||= wraps;
      other ||= !wraps;
      return;
    } else if (ts.isJsxFragment(node) || ts.isJsxSelfClosingElement(node)) {
      other = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return sends && !other;
}
