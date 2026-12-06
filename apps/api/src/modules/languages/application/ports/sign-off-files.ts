import type { MarketContext, Result } from '@mondapac/shared-kernel';

/** The largest approval file a lawyer sign-off takes (5 MiB; the table CHECK holds the same bound). */
export const MAX_SIGN_OFF_FILE_BYTES = 5 * 1024 * 1024;

/** Why an approval file was not stored: codes only, never a name or content. */
export type SignOffFileRefusal =
  /** Not a PDF (read from the first bytes, never from a name or a declared type). */
  | { readonly code: 'file.unsupported-type' }
  | { readonly code: 'file.too-large' }
  /** The malware scanner found a signature. */
  | { readonly code: 'file.infected' }
  /** A scanner is configured and gave no clean verdict: the file is not stored. */
  | { readonly code: 'file.scan-unavailable' }
  /** Object storage is not configured or failed. */
  | { readonly code: 'file.storage-unavailable' };

export interface StoredSignOffFile {
  readonly key: string;
  readonly sha256: Buffer;
  readonly size: number;
}

/**
 * Where the lawyer's approval files are kept (private object storage). The key is built by code
 * from the Market and the sign-off id, never from a request. Called outside any unit.
 */
export interface SignOffFiles {
  store(
    market: MarketContext,
    signOffId: string,
    bytes: Buffer,
  ): Promise<Result<StoredSignOffFile, SignOffFileRefusal>>;
  /** The bytes, or null when the object is gone; throws when storage is unavailable. */
  read(key: string): Promise<Buffer | null>;
}

export const SIGN_OFF_FILES = Symbol('SIGN_OFF_FILES');

/** A PDF by its first bytes (`%PDF-`). */
export const isPdf = (bytes: Uint8Array): boolean =>
  bytes.length >= 5 &&
  bytes[0] === 0x25 &&
  bytes[1] === 0x50 &&
  bytes[2] === 0x44 &&
  bytes[3] === 0x46 &&
  bytes[4] === 0x2d;
