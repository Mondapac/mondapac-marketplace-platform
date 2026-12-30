import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

// Real signals to a real process that runs the real main.ts and stop-signals.ts (main.spec.ts
// observes the calls instead). Only what they import is replaced. The process signals itself at a
// fixed point, so nothing here depends on how fast the machine is.

const ROLES = ['api', 'worker', 'photo-worker'] as const;
type Role = (typeof ROLES)[number];

const TIMEOUT_MS = 20_000;

/** A role file: signals the process while it loads or once it has started, as SIGNAL_AT says. */
const roleFile = (start: string) => `
  const { writeSync } = require('node:fs');
  const signalAt = (point) => {
    if (process.env.SIGNAL_AT === point) process.kill(process.pid, 'SIGTERM');
  };
  signalAt('loading');
  exports.${start} = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20)); // The real start asks the database.
    writeSync(1, 'started\\n');
    setTimeout(signalAt, 20, 'started');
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

/** Runs main.ts as `role`, which signals itself at `point`, and reports how it ended. */
function signalled(role: Role, point: 'loading' | 'started') {
  return new Promise<{ code: number | null; signal: string | null; output: string }>(
    (resolve, reject) => {
      const child = spawn(process.execPath, [join(root, 'main.js')], {
        env: { ...process.env, APP_ROLE: role, SIGNAL_AT: point },
        stdio: ['ignore', 'pipe', 'inherit'],
      });
      // A signal that is lost leaves the process running: end it, so the test fails with its output.
      const lost = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS / 2);
      let output = '';
      child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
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
  jest.setTimeout(TIMEOUT_MS);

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
