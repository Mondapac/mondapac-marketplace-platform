import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { freemem } from 'node:os';
import { join } from 'node:path';
import type { Result } from '@mondapac/shared-kernel';
import { err, ok } from '@mondapac/shared-kernel';
import type { CutoutEngine, CutoutFailureCode, CutoutMask } from './cutout-engine';

/** The messages between the worker and its child: a 12-byte header, then the pixels. */
export const CUTOUT_MAGIC = 0x43555431; // "CUT1"
const REQUEST_HEADER = 12;
const ANSWER_HEADER = 8;
/** The only codes a child may report; anything else is logged as `cutout.failed`. */
const CHILD_CODES: ReadonlySet<string> = new Set<CutoutFailureCode>([
  'cutout.unavailable',
  'cutout.out-of-memory',
  'cutout.failed',
]);
/** How long to wait for a killed child to really end before giving up on the next start. */
const KILL_WAIT_MS = 5_000;

export interface LocalCpuCutoutOptions {
  /** Path of the ONNX weights; never served, never logged with its content. */
  readonly modelPath: string;
  /** The SHA-256 (hex) the weights must have; checked before the first run and after a change. */
  readonly modelSha256: string;
  /** The memory the model needs, in bytes; a run starts only when this much is free. */
  readonly memoryNeedBytes: number;
  /** The most time one run may take; the child is killed after it. */
  readonly timeoutMs: number;
  /** The program that speaks the child protocol (default: this build's `cutout-child.js`). */
  readonly child: { readonly command: string; readonly args: readonly string[] };
  /** Memory free for this container, in bytes (default: the cgroup limit, else the host's). */
  readonly availableMemoryBytes?: () => number;
}

/** The memory this container may still use: the cgroup limit when there is one, else the host's. */
export function containerAvailableBytes(): number {
  const read = (path: string): number | null => {
    try {
      const text = readFileSync(path, 'utf8').trim();
      return /^\d+$/.test(text) ? Number(text) : null;
    } catch {
      return null;
    }
  };
  const limit =
    read('/sys/fs/cgroup/memory.max') ?? read('/sys/fs/cgroup/memory/memory.limit_in_bytes');
  const used =
    read('/sys/fs/cgroup/memory.current') ?? read('/sys/fs/cgroup/memory/memory.usage_in_bytes');
  // An unlimited cgroup reports "max" or a huge number: fall back to the host's free memory.
  if (limit !== null && used !== null && limit < 2 ** 50) return Math.max(0, limit - used);
  return freemem();
}

function sha256OfFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * The `local-cpu` cutout adapter (photo studio phase 2b): the model is run by a child process of
 * the photo worker on this machine's CPU, one photo at a time. The child gets no secrets (a bare
 * environment), the weights are checked against a pinned SHA-256 before the first run, a run starts
 * only when the container has the memory the model needs, and on the time limit or an abort the
 * child is killed and the engine waits for it to end before it takes another photo. An
 * out-of-memory kill of the child never takes the worker with it. Meant for staging (and a
 * production host only after john's decision); it is slow (about 30 s a photo).
 */
export class LocalCpuCutoutEngine implements CutoutEngine {
  readonly name = 'local-cpu';
  readonly version: string;
  #queue: Promise<unknown> = Promise.resolve();
  #verified: { size: number; mtimeMs: number } | null = null;

  constructor(private readonly options: LocalCpuCutoutOptions) {
    this.version = `${options.modelSha256.slice(0, 12)}`;
  }

  cutout(
    rgb: Uint8Array,
    width: number,
    height: number,
    signal?: AbortSignal,
  ): Promise<Result<CutoutMask, { readonly code: CutoutFailureCode }>> {
    // One photo at a time: runs wait for the one before them.
    const run = this.#queue.then(() => this.#run(rgb, width, height, signal));
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #weightsOk(): Promise<boolean> {
    try {
      const stat = statSync(this.options.modelPath);
      if (
        this.#verified !== null &&
        this.#verified.size === stat.size &&
        this.#verified.mtimeMs === stat.mtimeMs
      ) {
        return true;
      }
      const actual = await sha256OfFile(this.options.modelPath);
      if (actual !== this.options.modelSha256.toLowerCase()) return false;
      this.#verified = { size: stat.size, mtimeMs: stat.mtimeMs };
      return true;
    } catch {
      return false;
    }
  }

  async #run(
    rgb: Uint8Array,
    width: number,
    height: number,
    signal?: AbortSignal,
  ): Promise<Result<CutoutMask, { readonly code: CutoutFailureCode }>> {
    const aborted = (): boolean => signal?.aborted === true;
    if (aborted()) return err({ code: 'cutout.timeout' });
    if (rgb.length !== width * height * 3) return err({ code: 'cutout.failed' });
    if (!(await this.#weightsOk())) return err({ code: 'cutout.unavailable' });
    // The hash of large weights takes a while: an abort that came meanwhile must not start the child.
    if (aborted()) return err({ code: 'cutout.timeout' });
    const available = (this.options.availableMemoryBytes ?? containerAvailableBytes)();
    if (available < this.options.memoryNeedBytes) return err({ code: 'cutout.out-of-memory' });

    return new Promise((resolve) => {
      const { command, args } = this.options.child;
      const child = spawn(command, [...args], {
        stdio: ['pipe', 'pipe', 'pipe'],
        // No secrets and no database address reach the child.
        env: {
          CUTOUT_MODEL_PATH: this.options.modelPath,
          PATH: process.env['PATH'] ?? '',
        },
      });
      const out: Buffer[] = [];
      let outBytes = 0;
      let stderr = '';
      let settled = false;
      let reason: CutoutFailureCode | null = null;
      const maxOut = ANSWER_HEADER + width * height;

      const kill = (code: CutoutFailureCode): void => {
        if (reason === null) reason = code;
        child.kill('SIGKILL');
      };
      const timer = setTimeout(() => kill('cutout.timeout'), this.options.timeoutMs);
      const onAbort = (): void => kill('cutout.timeout');
      signal?.addEventListener('abort', onAbort, { once: true });

      const finish = (result: Result<CutoutMask, { readonly code: CutoutFailureCode }>): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(result);
      };
      // The answer is given only after the child has really ended (its memory is free again).
      const hardStop = setTimeout(
        () => child.kill('SIGKILL'),
        this.options.timeoutMs + KILL_WAIT_MS,
      );
      child.on('error', () => finish(err({ code: 'cutout.unavailable' })));
      child.stdout.on('data', (chunk: Buffer) => {
        outBytes += chunk.length;
        if (outBytes > maxOut) return kill('cutout.failed');
        out.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < 512) stderr += chunk.toString('utf8', 0, 512);
      });
      child.on('close', (exitCode, killSignal) => {
        clearTimeout(hardStop);
        if (reason !== null) return finish(err({ code: reason }));
        if (killSignal === 'SIGKILL') return finish(err({ code: 'cutout.out-of-memory' }));
        if (exitCode !== 0) {
          const last =
            stderr
              .trim()
              .split('\n')
              .pop()
              ?.replace(/^code:/, '') ?? '';
          return finish(
            err({ code: (CHILD_CODES.has(last) ? last : 'cutout.failed') as CutoutFailureCode }),
          );
        }
        const buffer = Buffer.concat(out);
        if (buffer.length !== maxOut) return finish(err({ code: 'cutout.failed' }));
        const w = buffer.readUInt32LE(0);
        const h = buffer.readUInt32LE(4);
        if (w !== width || h !== height) return finish(err({ code: 'cutout.failed' }));
        return finish(
          ok({
            width,
            height,
            data: new Uint8Array(buffer.buffer, buffer.byteOffset + ANSWER_HEADER, width * height),
          }),
        );
      });

      const header = Buffer.alloc(REQUEST_HEADER);
      header.writeUInt32LE(CUTOUT_MAGIC, 0);
      header.writeUInt32LE(width, 4);
      header.writeUInt32LE(height, 8);
      child.stdin.on('error', () => undefined);
      child.stdin.end(Buffer.concat([header, Buffer.from(rgb.buffer, rgb.byteOffset, rgb.length)]));
    });
  }
}

/** The compiled child script next to this file (the staging image runs the built app). */
export function defaultChildScript(): string {
  return join(__dirname, 'cutout-child.js');
}
