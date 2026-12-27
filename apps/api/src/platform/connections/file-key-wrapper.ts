import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import type { AppConfig } from '../config/app-config';
import { openEnvelope, sealEnvelope } from '../subject-keys/envelope';
import type { WrappedKey } from '../subject-keys/key-wrapper';
import { KeyWrapperMisconfiguredError } from '../subject-keys/kms-key-wrapper';
import type { ConnectionKeyBinding, ConnectionKeyWrapper } from './connection-key-binding';

const DOMAIN = 'mondapac.connection-key-wrap.file.v1';
const KEY_BYTES = 32;
const KEY_TEXT = /^[A-Za-z0-9_-]{43}$/;

/**
 * The wrapping key of a pilot on one computer: 32 random bytes in a file outside the database, made by
 * `scripts/connection-key.mjs` and never copied with the data (ADR-0080 decision 3). A copy of the
 * database alone therefore opens nothing. Whoever reads the computer's files has both, so this driver
 * refuses production and high-risk keys (`ConnectionVault`).
 */
export class FileKeyWrapper implements ConnectionKeyWrapper {
  readonly #key: Uint8Array;
  readonly #keyId: string;

  constructor(key: Uint8Array) {
    if (key.length !== KEY_BYTES) throw new TypeError('A wrapping key is 32 bytes');
    this.#key = key;
    this.#keyId = `file-${createHash('sha256').update(DOMAIN).update(key).digest('hex').slice(0, 16)}`;
  }

  /** Reads the key; errors name the variable and the problem, never the file's content. */
  static fromFile(
    path: string,
    { nodeEnv, nodeEnvExplicit }: Pick<AppConfig, 'nodeEnv' | 'nodeEnvExplicit'>,
  ): FileKeyWrapper {
    if (!nodeEnvExplicit || (nodeEnv !== 'development' && nodeEnv !== 'test')) {
      throw new KeyWrapperMisconfiguredError(
        'CONNECTION_KEY_WRAPPER=file starts only when NODE_ENV is explicitly "development" or "test"',
      );
    }
    let text: string;
    let mode: number;
    try {
      mode = statSync(path).mode;
      text = readFileSync(path, 'utf8').trim();
    } catch {
      throw new KeyWrapperMisconfiguredError(
        'CONNECTION_KEY_FILE cannot be read; make it with `node scripts/connection-key.mjs`',
      );
    }
    // Windows has no such bits; there the file is protected by its folder.
    if (process.platform !== 'win32' && (mode & 0o077) !== 0) {
      throw new KeyWrapperMisconfiguredError(
        'CONNECTION_KEY_FILE must be readable by its owner only',
      );
    }
    if (!KEY_TEXT.test(text)) {
      throw new KeyWrapperMisconfiguredError('CONNECTION_KEY_FILE does not hold a wrapping key');
    }
    return new FileKeyWrapper(Buffer.from(text, 'base64url'));
  }

  wrap(binding: ConnectionKeyBinding, dataKey: Uint8Array): Promise<WrappedKey> {
    const plain = Buffer.from(dataKey).toString('base64url');
    const wrappedKey = sealEnvelope(this.#key, bound(binding), plain);
    return Promise.resolve({ wrappedKey, wrappingKeyId: this.#keyId });
  }

  unwrap(binding: ConnectionKeyBinding, wrapped: WrappedKey): Promise<Uint8Array> {
    try {
      if (wrapped.wrappingKeyId !== this.#keyId) throw new Error('another wrapping key');
      const plain = openEnvelope(this.#key, bound(binding), wrapped.wrappedKey);
      return Promise.resolve(Buffer.from(plain, 'base64url'));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error('not opened'));
    }
  }
}

const bound = ({ holder, service, valueId }: ConnectionKeyBinding) => ({
  domain: DOMAIN,
  parts: [holder, service, valueId],
});
