import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDevCache } from './dev-cache.ts';

describe('clearDevCache', () => {
  let app: string;
  let cache: string;
  const warn = vi.fn();
  const lock = (content: string) => {
    writeFileSync(join(app, '.next/dev/lock'), content);
  };

  beforeEach(() => {
    warn.mockReset();
    app = mkdtempSync(join(tmpdir(), 'dev-cache-'));
    cache = join(app, '.next/dev/cache/turbopack');
    mkdirSync(join(cache, 'v1'), { recursive: true });
    writeFileSync(join(cache, 'v1/CURRENT'), 'x');
    writeFileSync(join(app, '.next/BUILD_ID'), 'x');
  });
  afterEach(() => {
    rmSync(app, { recursive: true, force: true });
  });

  it('deletes the cache of an earlier run and nothing else', () => {
    clearDevCache(app, warn);
    expect(existsSync(cache)).toBe(false);
    expect(existsSync(join(app, '.next/BUILD_ID'))).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('does nothing on a first start', () => {
    rmSync(join(app, '.next'), { recursive: true });
    clearDevCache(app, warn);
    expect(warn).not.toHaveBeenCalled();
  });

  it('deletes the cache when the server of the lock file was killed', () => {
    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    lock(JSON.stringify({ pid: dead, port: 3003 }));
    clearDevCache(app, warn);
    expect(existsSync(cache)).toBe(false);
  });

  it.each([
    ['damaged', '{'],
    ["a stale one with this process's own pid", JSON.stringify({ pid: process.pid })],
  ])('deletes the cache when the lock file is %s', (_name, content) => {
    lock(content);
    clearDevCache(app, warn);
    expect(existsSync(cache)).toBe(false);
  });

  it('keeps the cache of a dev server that still runs, and says so', () => {
    lock(JSON.stringify({ pid: process.ppid, port: 3003 }));
    clearDevCache(app, warn);
    expect(existsSync(cache)).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('another dev server'));
  });

  it('keeps the cache when the lock file cannot be read', () => {
    mkdirSync(join(app, '.next/dev/lock')); // Reading a directory fails (EISDIR), like a locked file.
    clearDevCache(app, warn);
    expect(existsSync(cache)).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('the dev servers', () => {
  it.each(['web', 'seller', 'admin', 'agent'])(
    'apps/%s clears the cache before Next starts',
    (name) => {
      const source = readFileSync(
        join(import.meta.dirname, `../../../apps/${name}/server.mjs`),
        'utf8',
      );
      const clear = source.search(/^if \(dev\) clearDevCache\(import\.meta\.dirname\);$/m);
      expect(clear).toBeGreaterThan(-1);
      expect(clear).toBeLessThan(source.search(/^const app = next\(/m));
    },
  );
});
