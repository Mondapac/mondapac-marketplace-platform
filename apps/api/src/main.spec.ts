import type { StartedWorker } from './start-worker';

// The process entry itself (platform persistence design 8, PA7), not only the config loader:
// main.ts is loaded as `node dist/main` loads it, with the role entries and the `.env` loader
// replaced, and with process.exit, process.once and console.error observed.

jest.mock('./load-env-file', () => ({ loadEnvFile: jest.fn() }));
jest.mock('./start-api', () => ({ startApi: jest.fn() }));
// The real file loads the module graph, which takes seconds. What was wired when main.ts asked for it:
const mockWired: string[] = [];
const mockWiredAtLoad: string[][] = [];
jest.mock('./start-worker', () => {
  mockWiredAtLoad.push([...mockWired]);
  return { startWorker: jest.fn() };
});
jest.mock('./start-photo-worker', () => ({ startPhotoWorker: jest.fn() }));

const BASE_ENV = {
  NODE_ENV: 'test',
  HOSTED_MARKETS: 'AU,ZZ',
  DATABASE_URL: 'postgresql://unused:unused@127.0.0.1:1/unused',
};

/** Lets the entry's promise chains settle. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

interface Booted {
  readonly exit: jest.SpyInstance;
  readonly error: jest.SpyInstance;
  readonly listeners: Map<string, () => void>;
  readonly startApi: jest.Mock;
  readonly startWorker: jest.Mock;
  readonly startPhotoWorker: jest.Mock;
}

/** Loads a fresh copy of main.ts under `env`, the role entries resolving as given. */
async function boot(
  env: Record<string, string>,
  started: {
    api?: unknown;
    worker?: Partial<StartedWorker> | Promise<Partial<StartedWorker>>;
    photoWorker?: { stop: jest.Mock };
  } = {},
): Promise<Booted> {
  const savedEnv = process.env;
  process.env = { ...env };
  const exit = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const listeners = new Map<string, () => void>();
  jest
    .spyOn(process, 'once')
    .mockImplementation(
      ((signal: string, listener: () => void) =>
        listeners.set(signal, listener) && process) as never,
    );
  jest
    .spyOn(process, 'off')
    .mockImplementation(
      ((signal: string, listener: () => void) =>
        listeners.get(signal) === listener && listeners.delete(signal) && process) as never,
    );
  let startApi!: jest.Mock;
  let startWorker!: jest.Mock;
  let startPhotoWorker!: jest.Mock;
  try {
    // A fresh registry per case, so main.ts runs its entry again. require, not import(): the
    // dynamic import of this ESM-enabled Jest run does not go through ts-jest's CJS output.
    jest.isolateModules(() => {
      startApi = jest.requireMock<{ startApi: jest.Mock }>('./start-api').startApi;
      startWorker = jest.requireMock<{ startWorker: jest.Mock }>('./start-worker').startWorker;
      startPhotoWorker = jest.requireMock<{ startPhotoWorker: jest.Mock }>(
        './start-photo-worker',
      ).startPhotoWorker;
      startPhotoWorker.mockResolvedValue(started.photoWorker);
      startApi.mockResolvedValue(started.api);
      startWorker.mockResolvedValue(started.worker);
      jest.requireActual('./main');
    });
    await settle();
  } finally {
    process.env = savedEnv;
  }
  return { exit, error, listeners, startApi, startWorker, startPhotoWorker };
}

afterEach(() => jest.restoreAllMocks());

describe('the process entry, main.ts (P 8, PA7)', () => {
  it.each<[string, Record<string, string>]>([
    ['missing', { ...BASE_ENV }],
    ['empty', { ...BASE_ENV, APP_ROLE: '' }],
    ['unknown', { ...BASE_ENV, APP_ROLE: 'scheduler' }],
    ['of the wrong case', { ...BASE_ENV, APP_ROLE: 'Worker' }],
  ])('fails boot with exit 1 when APP_ROLE is %s, before either role starts', async (_c, env) => {
    const { exit, error, startApi, startWorker } = await boot(env);

    expect(error).toHaveBeenCalledWith(expect.stringMatching(/APP_ROLE is required/));
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(startApi).not.toHaveBeenCalled();
    expect(startWorker).not.toHaveBeenCalled();
  });

  it('starts the api role and only it, leaving its signals to Nest', async () => {
    const { exit, listeners, startApi, startWorker } = await boot(
      { ...BASE_ENV, APP_ROLE: 'api' },
      { api: {} },
    );

    expect(startApi).toHaveBeenCalledWith(expect.objectContaining({ appRole: 'api' }));
    expect(startWorker).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });

  it('starts the photo-worker role and only it, and exits 0 after a clean stop on SIGTERM', async () => {
    const stop = jest.fn().mockResolvedValue(undefined);
    const { exit, listeners, startApi, startWorker, startPhotoWorker } = await boot(
      { ...BASE_ENV, APP_ROLE: 'photo-worker' },
      { photoWorker: { stop } },
    );
    expect(startPhotoWorker).toHaveBeenCalledWith(
      expect.objectContaining({
        appRole: 'photo-worker',
        photoWorker: { concurrency: 1, jobTimeoutMs: 60_000 },
      }),
    );
    expect(startApi).not.toHaveBeenCalled();
    expect(startWorker).not.toHaveBeenCalled();
    expect([...listeners.keys()]).toEqual(['SIGTERM', 'SIGINT']);

    listeners.get('SIGTERM')!();
    await settle();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('exits 1 when a self-check refuses the photo worker', async () => {
    const { exit, startApi } = await boot({ ...BASE_ENV, APP_ROLE: 'photo-worker' });
    expect(exit).toHaveBeenCalledWith(1);
    expect(startApi).not.toHaveBeenCalled();
  });

  it('exits 1 when a self-check refuses the api', async () => {
    const { exit } = await boot({ ...BASE_ENV, APP_ROLE: 'api' }, { api: undefined });

    expect(exit).toHaveBeenCalledWith(1);
  });

  it('exits 1 when a self-check refuses the worker', async () => {
    const { exit, startApi } = await boot({ ...BASE_ENV, APP_ROLE: 'worker' });

    expect(exit).toHaveBeenCalledWith(1);
    expect(startApi).not.toHaveBeenCalled();
  });

  it.each(['SIGTERM', 'SIGINT'])('exits 0 after a clean worker stop on %s', async (signal) => {
    const stop = jest.fn().mockResolvedValue(undefined);
    const { exit, listeners, startApi } = await boot(
      { ...BASE_ENV, APP_ROLE: 'worker' },
      { worker: { stop } },
    );
    expect(startApi).not.toHaveBeenCalled();
    expect([...listeners.keys()]).toEqual(['SIGTERM', 'SIGINT']);
    expect(exit).not.toHaveBeenCalled();

    listeners.get(signal)!();
    await settle();

    expect(stop).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('wires the signals before it loads the module graph', async () => {
    const savedEnv = process.env;
    process.env = { ...BASE_ENV };
    jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest
      .spyOn(process, 'once')
      .mockImplementation(((signal: string) => mockWired.push(signal) && process) as never);
    mockWiredAtLoad.length = 0;
    try {
      // Not through boot(): it loads the role entries itself, before main.ts does.
      jest.isolateModules(() => jest.requireActual('./main'));
      await settle();
    } finally {
      process.env = savedEnv;
    }

    expect(mockWiredAtLoad).toEqual([['SIGTERM', 'SIGINT']]);
  });

  it.each(['SIGTERM', 'SIGINT'])('exits 0 on %s while the worker still starts', async (signal) => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const { exit, listeners } = await boot(
      { ...BASE_ENV, APP_ROLE: 'worker' },
      { worker: new Promise<never>(() => undefined) },
    );
    expect(exit).not.toHaveBeenCalled();

    listeners.get(signal)!();

    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('exits 1 when the worker stop fails', async () => {
    const stop = jest.fn().mockRejectedValue(new Error('close failed'));
    const { exit, listeners } = await boot(
      { ...BASE_ENV, APP_ROLE: 'worker' },
      { worker: { stop } },
    );

    listeners.get('SIGTERM')!();
    await settle();

    expect(exit).toHaveBeenCalledWith(1);
  });
});
