import { readdirSync } from 'node:fs';
import path from 'node:path';
import * as ts from 'typescript';

// Which use cases change something, and which of them write an audit row (Audit log upgrade, PR
// 4.1). It reads the source tree through the TypeScript type checker and follows the code from
// each use case's `handle`: the functions it calls, the ports it uses (to what the wiring binds to
// them) and the use cases of the system rule it runs. A use case CHANGES when a read-write unit of
// work is on that way (`UnitOfWork.run` without `readOnly: true`, or `runOnce`), and it AUDITS when
// a call of `AuditWriter.record` in its own module (or a shared helper of the platform) is: the row
// of another module never counts. No database and no wiring runs.
//
// What it does not see:
// - whether the row is written on EVERY branch, or in the same unit as the change. A row for a view
//   or a refusal of the same use case counts too;
// - whether it is the row of THIS act: a helper that several use cases share answers for all of them;
// - what another use case does that this one runs with `.execute` (a bulk use case): only system use
//   cases are followed, the others are judged under their own name;
// - what stands behind another module's facade.
// The use case's own tests hold those. It is a net against the use case that nobody thought
// about, not a proof of each row.

const API_ROOT = path.resolve(__dirname, '../..');
/** The generated Prisma client (not in git): no unit and no audit row starts there. */
const PRISMA_CLIENT = path.join(API_ROOT, 'src/generated') + path.sep;
const UNIT_OF_WORK_SOURCE = path.join(API_ROOT, 'src/platform/unit-of-work/unit-of-work.ts');
const AUDIT_WRITER_SOURCE = path.join(API_ROOT, 'src/platform/audit/audit-writer.ts');
const USE_CASE_PATH = /^modules\/([^/]+)\/application\/use-cases\/([^/]+)\.use-case\.ts$/;
/** Where objects are built once at start-up: what these files reach is part of the wiring. */
const WIRING_PATH = /\.module\.ts$|providers[^/]*\.ts$|^platform\//;

export interface UseCaseCoverage {
  /** `<module>.<file stem>`, the name the use case declares. */
  readonly name: string;
  readonly changes: boolean;
  /** It reaches a row of its own module (or of a shared helper of the platform). */
  readonly audits: boolean;
  /** The other modules whose rows it reaches, when it reaches none of its own. */
  readonly rowsOf: readonly string[];
}

/** What one function body does and mentions. */
interface Body {
  /** Declarations with a body that this one names: functions, methods, constants, classes. */
  readonly names: Set<ts.Node>;
  /** Members of interfaces and abstract classes that this one names. */
  readonly ports: Set<ts.Node>;
  readonly changes: boolean;
  readonly audits: boolean;
}

const toPosix = (file: string): string => file.split(path.sep).join('/');

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) return sourceFiles(full);
      return /(?<!\.spec|\.d)\.ts$/.test(entry.name) ? [full] : [];
    })
    .filter((file) => !file.startsWith(PRISMA_CLIENT))
    .sort();
}

/** The program without the types of the Prisma client: they take most of the memory. */
function programOf(files: readonly string[]): ts.Program {
  const config = ts.readConfigFile(path.join(API_ROOT, 'tsconfig.json'), (file) =>
    ts.sys.readFile(file),
  );
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, API_ROOT);
  const options = { ...parsed.options, noEmit: true };
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, version, ...rest) =>
    path.resolve(fileName).startsWith(PRISMA_CLIENT)
      ? ts.createSourceFile(fileName, 'export {};', version)
      : read(fileName, version, ...rest);
  return ts.createProgram({ rootNames: files, options, host });
}

const nameOf = (node: ts.Node | undefined): string | null =>
  node !== undefined && (ts.isIdentifier(node) || ts.isStringLiteral(node)) ? node.text : null;

const memberNamed = (node: ts.ClassDeclaration, name: string): ts.ClassElement | undefined =>
  node.members.find((member) => nameOf(member.name) === name);

const isTopLevelVariable = (node: ts.Node): node is ts.VariableDeclaration =>
  ts.isVariableDeclaration(node) && ts.isSourceFile(node.parent.parent.parent);

/** A member with a type and no body: what stands behind it is bound somewhere else. */
const isPortMember = (node: ts.Node): boolean =>
  ts.isPropertySignature(node) ||
  ts.isMethodSignature(node) ||
  (ts.isMethodDeclaration(node) && node.body === undefined);

/** The outermost declaration around a node: the function or constant that builds it. */
function builderOf(node: ts.Node): ts.Node | null {
  let builder: ts.Node | null = null;
  for (let at = node.parent; at !== undefined && !ts.isSourceFile(at); at = at.parent) {
    if (ts.isFunctionDeclaration(at) || ts.isClassElement(at) || isTopLevelVariable(at)) {
      builder = at;
    }
  }
  return builder;
}

class SourceGraph {
  readonly useCases: {
    readonly name: string;
    readonly module: string;
    readonly handle: ts.Node;
  }[] = [];
  private readonly program: ts.Program;
  private readonly checker: ts.TypeChecker;
  private readonly files: readonly string[];
  /** A port member and everything that implements it, whoever binds it. */
  private readonly implementers = new Map<ts.Node, Set<ts.Node>>();
  private readonly bodies = new Map<ts.Node, Body>();
  private readonly modules = new Map<ts.SourceFile, string | null>();
  private readonly wired = new Set<ts.Node>();

  constructor(private readonly sourceRoot: string) {
    this.files = sourceFiles(sourceRoot);
    this.program = programOf(this.files);
    this.checker = this.program.getTypeChecker();
    this.linkImplementers();
    this.markWiring();
  }

  /** Follows one use case from `handle`. A row of its own module ends the walk. */
  coverageOf(useCase: { name: string; module: string; handle: ts.Node }): UseCaseCoverage {
    const seen = new Map<ts.Node, Set<string>>();
    const reached = new Set<ts.Node>();
    // An object built by a function that nothing has reached yet: it waits for that function.
    const waiting = new Map<ts.Node, [ts.Node, string][]>();
    const queue: [ts.Node, string][] = [];
    const push = (node: ts.Node, asking: string): void => {
      const module = this.moduleOf(node) ?? asking;
      const modules = seen.get(node);
      if (modules?.has(module) === true) return;
      if (modules === undefined) seen.set(node, new Set([module]));
      else modules.add(module);
      queue.push([node, module]);
      if (reached.has(node)) return;
      reached.add(node);
      for (const [built, from] of waiting.get(node) ?? []) push(built, from);
      waiting.delete(node);
    };

    let changes = false;
    const rowsOf = new Set<string>();
    push(useCase.handle, useCase.module);
    for (let at = 0; at < queue.length; at += 1) {
      const [node, module] = queue[at]!;
      const body = this.bodyOf(node);
      if (body.audits) {
        if (module === useCase.module) {
          return { name: useCase.name, changes: true, audits: true, rowsOf: [] };
        }
        rowsOf.add(module);
      }
      changes ||= body.changes;
      for (const named of body.names) push(named, module);
      for (const port of body.ports) {
        for (const { node: bound, builder } of this.boundTo(port, module)) {
          if (builder === null || this.wired.has(builder) || reached.has(builder)) {
            push(bound, module);
          } else {
            waiting.set(builder, [...(waiting.get(builder) ?? []), [bound, module]]);
          }
        }
      }
    }
    return { name: useCase.name, changes, audits: false, rowsOf: [...rowsOf].sort() };
  }

  /**
   * What stands behind a port for the module that asks. A port of the platform, or one that
   * another module implements, has one implementation per module (a repository, a hook): only the
   * asking module's own, the platform's and the port owner's count, else every use case would
   * reach every other module. An object literal counts only when its builder does.
   */
  private boundTo(port: ts.Node, asking: string): { node: ts.Node; builder: ts.Node | null }[] {
    const owner = this.moduleOf(port);
    return [...(this.implementers.get(port) ?? [])]
      .filter((node) => {
        const module = this.moduleOf(node);
        return module === null || module === owner || module === asking;
      })
      .map((node) => ({
        node,
        builder: ts.isObjectLiteralExpression(node.parent) ? builderOf(node) : null,
      }));
  }

  private relative(node: ts.Node): string {
    return toPosix(path.relative(this.sourceRoot, node.getSourceFile().fileName));
  }

  private inTree(node: ts.Node): boolean {
    const file = node.getSourceFile();
    return file.fileName.startsWith(this.sourceRoot) && !file.isDeclarationFile;
  }

  private moduleOf(node: ts.Node): string | null {
    const file = node.getSourceFile();
    let module = this.modules.get(file);
    if (module === undefined) {
      module = /^modules\/([^/]+)\//.exec(this.relative(node))?.[1] ?? null;
      this.modules.set(file, module);
    }
    return module;
  }

  private target(symbol: ts.Symbol | undefined): ts.Symbol | undefined {
    return symbol !== undefined && symbol.flags & ts.SymbolFlags.Alias
      ? this.checker.getAliasedSymbol(symbol)
      : symbol;
  }

  /** The declarations behind an identifier. */
  private declarationsAt(node: ts.Node): readonly ts.Declaration[] {
    const symbol =
      ts.isIdentifier(node) && ts.isShorthandPropertyAssignment(node.parent)
        ? this.checker.getShorthandAssignmentValueSymbol(node.parent)
        : this.checker.getSymbolAtLocation(node);
    return this.target(symbol)?.declarations ?? [];
  }

  // ---- What implements a port ----

  private linkImplementers(): void {
    const sources = this.files.map((file) => this.program.getSourceFile(file)!);
    // The names a port member can have: asking the checker for every object literal takes minutes.
    const portNames = new Set<string>();
    const each = (visit: (node: ts.Node) => void): void => {
      const walk = (node: ts.Node): void => {
        visit(node);
        ts.forEachChild(node, walk);
      };
      sources.forEach(walk);
    };
    each((node) => {
      const isFunctionTyped =
        ts.isMethodSignature(node) ||
        (ts.isPropertySignature(node) && node.type !== undefined && this.mayBeCallable(node.type));
      const name = isFunctionTyped ? nameOf(node.name) : null;
      if (name !== null) portNames.add(name);
    });
    each((node) => {
      if (ts.isClassDeclaration(node)) this.linkClass(node);
      else if (ts.isObjectLiteralExpression(node)) this.linkLiteral(node, portNames);
    });
  }

  private mayBeCallable(type: ts.TypeNode): boolean {
    if (ts.isFunctionTypeNode(type)) return true;
    if (ts.isParenthesizedTypeNode(type)) return this.mayBeCallable(type.type);
    if (ts.isUnionTypeNode(type)) return type.types.some((member) => this.mayBeCallable(member));
    if (ts.isTypeReferenceNode(type)) {
      return this.declarationsAt(
        ts.isQualifiedName(type.typeName) ? type.typeName.right : type.typeName,
      ).some(
        (declared) => ts.isTypeAliasDeclaration(declared) && this.mayBeCallable(declared.type),
      );
    }
    return ts.isIndexedAccessTypeNode(type);
  }

  private link(member: ts.Symbol | undefined, implementer: ts.Node): void {
    for (const declared of member?.declarations ?? []) {
      if (declared === implementer) continue;
      const known = this.implementers.get(declared);
      if (known === undefined) this.implementers.set(declared, new Set([implementer]));
      else known.add(implementer);
    }
  }

  private linkClass(node: ts.ClassDeclaration): void {
    this.addUseCase(node);
    for (const base of (node.heritageClauses ?? []).flatMap((clause) => clause.types)) {
      const type = this.checker.getTypeAtLocation(base);
      for (const member of node.members) {
        const name = nameOf(member.name);
        if (name !== null) this.link(type.getProperty(name), member);
      }
    }
  }

  private linkLiteral(node: ts.ObjectLiteralExpression, portNames: ReadonlySet<string>): void {
    const members = node.properties.filter((member) => {
      const name = nameOf(member.name);
      if (name === null || !portNames.has(name)) return false;
      return !ts.isPropertyAssignment(member) || !ts.isLiteralExpression(member.initializer);
    });
    if (members.length === 0) return;
    const contextual = this.checker.getContextualType(node);
    if (contextual === undefined) return;
    const type = this.checker.getNonNullableType(contextual);
    for (const member of members) {
      this.link(this.checker.getPropertyOfType(type, nameOf(member.name)!), member);
    }
  }

  private addUseCase(node: ts.ClassDeclaration): void {
    const match = USE_CASE_PATH.exec(this.relative(node));
    const handle = memberNamed(node, 'handle');
    if (match === null || handle === undefined) return;
    // A use case of the system rule has no person behind it; it counts where a person's use case
    // runs it.
    if (this.isSystemUseCase(node)) return;
    this.useCases.push({ name: `${match[1]}.${match[2]}`, module: match[1]!, handle });
  }

  private isSystemUseCase(node: ts.ClassDeclaration): boolean {
    const access = memberNamed(node, 'access');
    return access !== undefined && /kind: 'system'/.test(access.getText());
  }

  // ---- What the wiring builds ----

  /** Every function and constant that a module file, a providers file or the platform reaches. */
  private markWiring(): void {
    const queue = this.files
      .filter((file) => WIRING_PATH.test(toPosix(path.relative(this.sourceRoot, file))))
      .flatMap((file) => [...this.program.getSourceFile(file)!.statements])
      .flatMap((statement): ts.Node[] => {
        if (ts.isVariableStatement(statement)) return [...statement.declarationList.declarations];
        if (ts.isClassDeclaration(statement)) return [statement, ...statement.members];
        return [statement];
      });
    for (let node = queue.pop(); node !== undefined; node = queue.pop()) {
      if (this.wired.has(node)) continue;
      this.wired.add(node);
      for (const named of this.bodyOf(node).names) {
        const isMethodOfClass =
          ts.isMethodDeclaration(named) && ts.isClassDeclaration(named.parent);
        if (!isMethodOfClass && !USE_CASE_PATH.test(this.relative(named))) queue.push(named);
      }
    }
  }

  // ---- What one body does ----

  private bodyOf(node: ts.Node): Body {
    let body = this.bodies.get(node);
    if (body === undefined) {
      body = this.read(node);
      this.bodies.set(node, body);
    }
    return body;
  }

  private read(root: ts.Node): Body {
    const names = new Set<ts.Node>();
    const ports = new Set<ts.Node>();
    let changes = false;
    let audits = false;
    const walk = (node: ts.Node): void => {
      if (ts.isTypeNode(node)) return;
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const method = node.expression.name;
        changes ||= this.opensReadWriteUnit(node, method);
        audits ||= this.isMethodOf(method, AUDIT_WRITER_SOURCE, ['record']);
        if (method.text === 'execute') {
          const handle = this.systemHandleOf(node.expression.expression);
          if (handle !== undefined) names.add(handle);
        }
      }
      // `this.#record(...)` too: most use cases do their work in a private method.
      if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
        for (const declared of this.declarationsAt(node)) {
          if (!this.inTree(declared)) continue;
          if (isPortMember(declared)) ports.add(declared);
          else if (this.hasBody(declared)) names.add(declared);
        }
      }
      ts.forEachChild(node, walk);
    };
    if (ts.isClassDeclaration(root)) {
      // Building an object runs its constructor and its fields, not its methods.
      root.members
        .filter((member) => ts.isConstructorDeclaration(member) || ts.isPropertyDeclaration(member))
        .forEach((member) => ts.forEachChild(member, walk));
    } else {
      ts.forEachChild(root, walk);
    }
    return { names, ports, changes, audits };
  }

  private hasBody(node: ts.Declaration): boolean {
    return (
      ts.isFunctionLike(node) ||
      ts.isPropertyDeclaration(node) ||
      ts.isPropertyAssignment(node) ||
      ts.isShorthandPropertyAssignment(node) ||
      ts.isClassDeclaration(node) ||
      (isTopLevelVariable(node) && node.initializer !== undefined)
    );
  }

  private isMethodOf(method: ts.Node, source: string, names: readonly string[]): boolean {
    if (!names.includes(method.getText())) return false;
    return this.declarationsAt(method).some(
      (declared) => path.resolve(declared.getSourceFile().fileName) === source,
    );
  }

  private opensReadWriteUnit(call: ts.CallExpression, method: ts.Node): boolean {
    return (
      this.isMethodOf(method, UNIT_OF_WORK_SOURCE, ['run', 'runOnce']) &&
      !call.arguments.some((argument) => /^\{[^{}]*readOnly: true/.test(argument.getText()))
    );
  }

  /** `<use case>.execute(...)` of a system use case: the caller answers for its rows. */
  private systemHandleOf(receiver: ts.Expression): ts.Node | undefined {
    return (this.checker.getTypeAtLocation(receiver).getSymbol()?.declarations ?? [])
      .filter(ts.isClassDeclaration)
      .filter((node) => this.inTree(node) && USE_CASE_PATH.test(this.relative(node)))
      .filter((node) => this.isSystemUseCase(node))
      .map((node) => memberNamed(node, 'handle'))
      .find((handle) => handle !== undefined);
  }
}

/** Reads a source tree that holds `modules/` (the API's `src/`, or a fixture tree). */
export function auditCoverage(sourceRoot: string): UseCaseCoverage[] {
  const graph = new SourceGraph(sourceRoot);
  return graph.useCases.map((useCase) => graph.coverageOf(useCase));
}
