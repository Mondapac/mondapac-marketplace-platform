import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

// Real signals to a real process that runs the real main.ts and stop-signals.ts (main.spec.ts
// observes the calls instead). Only what they import is replaced: each role file blocks the event
// loop while it loads, as the module graph does, and starts a moment later.

const ROLES = ['api', 'worker', 'photo-worker'] as const;
type Role = (typeof ROLES)[number];

const LOAD_MS = 150;
/** A role file: says that it loads, blocks, and exports a start that says so too. */
const roleFile = (start: string) => `
  const { writeSync } = require('node:fs');
  writeSync(1, 'loading\\n');
  for (const end = Date.now() + ${LOAD_MS}; Date.now() < end;);
  exports.${start} = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20)); // The real start asks the database.
    writeSync(1, 'started\\n');
    setInterval(() => undefined, 1000);
    return { stop: async () => writeSync(1, 'stopped\\n') };
  };`;

let root: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'main-signals-'));
  const files: Record<string, string> = {
    'package.json': '{ "type": "commonjs" }',
    'node_modules/reflect-metadata/index.js': '',
    'load-env-file.js': 'exports.loadEnvFile = () => undefined;',
    'shop-search-token.js': 'exports.takeShopSearchToken = () => undefined;',
    'platform/config/app-config.js':
      'exports.loadAppConfig = (env) => ({ appRole: env.APP_ROLE });',
    'start-api.js': roleFile('startApi'),
    'start-worker.js': roleFile('startWorker'),
    'start-photo-worker.js': roleFile('startPhotoWorker'),
  };
  for (const name of ['main', 'stop-signals']) {
    files[`${name}.js`] = transpileModule(readFileSync(join(__dirname, `${name}.ts`), 'utf8'), {
      compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2023 },
    }).outputText;
  }
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

/** Runs main.ts as `role`, sends SIGTERM when it first prints `when`, and reports how it ended. */
function signalled(role: Role, when: 'loading' | 'started') {
  return new Promise<{ code: number | null; signal: string | null; output: string }>(
    (resolve, reject) => {
      const child = spawn(process.execPath, [join(root, 'main.js')], {
        env: { ...process.env, APP_ROLE: role },
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      // A signal that is lost leaves the process running: end it, so the test fails with its output.
      const lost = setTimeout(() => child.kill('SIGKILL'), 3000);
      let output = '';
      let sent = false;
      child.stdout.on('data', (chunk: Buffer) => {
        output += chunk.toString();
        if (!sent && output.includes(when)) sent = child.kill('SIGTERM');
      });
      child.on('error', reject);
      child.on('close', (code, signal) => {
        clearTimeout(lost);
        resolve({ code, signal, output });
      });
    },
  );
}

// Windows has no SIGTERM: kill() ends the process there without asking it.
const describeWithSignals = process.platform === 'win32' ? describe.skip : describe;

describeWithSignals('SIGTERM to the process entry, main.ts (P 8)', () => {
  it.each(ROLES)('ends the %s with exit 0 while its files load, before it starts', async (role) => {
    const { code, signal, output } = await signalled(role, 'loading');

    expect({ code, signal }).toEqual({ code: 0, signal: null });
    expect(output).toContain('Stopped by SIGTERM before it had started');
    expect(output.split('\n')).not.toContain('started');
  });

  it.each(['worker', 'photo-worker'] as const)('stops a started %s, exit 0', async (role) => {
    const { code, signal, output } = await signalled(role, 'started');

    expect({ code, signal }).toEqual({ code: 0, signal: null });
    expect(output).toContain('stopped\n');
  });
});
