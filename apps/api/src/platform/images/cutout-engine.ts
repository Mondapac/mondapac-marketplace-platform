import type { Result } from '@mondapac/shared-kernel';

/** Why an engine gave no mask. Codes only; never a file name or content. */
export type CutoutFailureCode =
  'cutout.unavailable' | 'cutout.timeout' | 'cutout.out-of-memory' | 'cutout.failed';

/** A foreground mask: one byte per pixel (0 = background, 255 = product), `width * height` bytes. */
export interface CutoutMask {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/**
 * The port of the cutout engine (photo studio phase 2). An adapter takes the retouched working
 * picture (8-bit RGB, 3 channels, at most 1600 px on a side) and answers a mask of the same size.
 * Adapters: `local-cpu` (the model run on this machine, one photo at a time) and `aws-batch-gpu`
 * (the on-demand GPU service). The engine only ever sees pixels, never a key, a seller or a
 * product; its output is a mask and never decides anything (AI rule R2).
 */
export interface CutoutEngine {
  /** A short stable name for logs and the step log, for example `local-cpu`. */
  readonly name: string;
  /** Changes whenever the model or its settings change; part of the job's idempotency key. */
  readonly version: string;
  /**
   * `signal` aborts when the job's time is up: the adapter must then stop the work and free its
   * memory (kill the child process) before it answers, so the next job never starts beside it.
   */
  cutout(
    rgb: Uint8Array,
    width: number,
    height: number,
    signal?: AbortSignal,
  ): Promise<Result<CutoutMask, { readonly code: CutoutFailureCode }>>;
}

/** The engine in use, or null while no engine is switched on (phase 2: always null until 2b). */
export const CUTOUT_ENGINE = Symbol('CUTOUT_ENGINE');
