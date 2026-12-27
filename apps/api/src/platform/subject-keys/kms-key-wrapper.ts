import { DecryptCommand, DescribeKeyCommand, EncryptCommand, KMSClient } from '@aws-sdk/client-kms';
import { randomBytes } from 'node:crypto';
import type { KeyBinding, KeyWrapper, WrappedKey } from './key-wrapper';
import { SubjectKeyIntegrityError } from './subject-key-service';

const FORMAT = 'kms1';
const DATA_KEY_BYTES = 32;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
/** `subject_keys_wrapped_key_check` (migration 20261007161616): the column holds 1024 characters. */
const WRAPPED_KEY_MAX_CHARS = 1024;
/** KMS answers that mean the stored value or its binding is wrong, not that KMS is away. */
const INTEGRITY_FAILURES: ReadonlySet<string> = new Set([
  'InvalidCiphertextException',
  'IncorrectKeyException',
]);

export interface KmsKeyWrapperOptions {
  /** The full key ARN (never an alias): stored as `wrappingKeyId` and pinned on every decrypt. */
  readonly keyArn: string;
  /** The key's region, taken from its ARN. */
  readonly region: string;
}

/** What one KMS key wraps data keys for: its name, its encryption context and the start-up probe. */
export interface KmsKeyPurpose<Binding> {
  /** Named in the start-up errors, e.g. `subject-key`. */
  readonly label: string;
  /** The encryption context of a binding (PF 4 row 10); ids only, logged by CloudTrail. */
  readonly contextOf: (binding: Binding) => Record<string, string>;
  /** The binding of the start-up round trip; no row ever has it. */
  readonly probe: Binding;
}

const SUBJECT_KEY_PURPOSE: KmsKeyPurpose<KeyBinding> = {
  label: 'subject-key',
  contextOf: (binding) => ({
    'mondapac:purpose': 'subject-key-wrap.v1',
    'mondapac:market': binding.marketId,
    'mondapac:subject': binding.subjectId,
    'mondapac:key-version': String(binding.keyVersion),
  }),
  probe: {
    marketId: 'start-up-probe',
    subjectId: '00000000-0000-0000-0000-000000000000',
    keyVersion: 0,
  },
};

/** A start-up check of the KMS key failed: the process must not start (names no secret). */
export class KeyWrapperMisconfiguredError extends Error {
  override readonly name = 'KeyWrapperMisconfiguredError';
}

/**
 * KMS could not be reached or refused the call for a reason other than the value itself
 * (throttling, network, access, a disabled key). Never an erasure (PF 4 row 7); carries no value.
 */
export class KeyWrapperUnavailableError extends Error {
  override readonly name = 'KeyWrapperUnavailableError';
  constructor(
    readonly operation: 'wrap' | 'unwrap',
    readonly reason: string,
  ) {
    super(`The key service is unavailable (${operation}: ${reason})`);
  }
}

/**
 * The deployed regional wrapping key (platform-foundations design 4 row 10): an AWS KMS symmetric
 * key (SYMMETRIC_DEFAULT, AES-256-GCM inside KMS). The data key leaves the process only inside an
 * Encrypt request over TLS and is never logged. Only this file imports the KMS client, so the
 * connection keys (`platform/connections`, ADR-0080) wrap through {@link KmsDataKeyWrapper} too,
 * with their own key and purpose.
 *
 * - Format: `kms1.<base64url of the KMS ciphertext blob>` (K1).
 * - `wrappingKeyId` is the key ARN; automatic KMS key rotation keeps it, and old blobs still
 *   decrypt. A row wrapped by another key (the local stand-in included) does not unwrap here.
 * - Binding: the encryption context carries the Market, the subject and the key version, so a
 *   wrapped key moved to another row does not decrypt (KMS authenticates the context). The
 *   context is visible in CloudTrail: it holds ids only, never personal data.
 * - Decrypt names the key (`KeyId`), so a blob of any other key is refused by KMS itself.
 */
export class KmsDataKeyWrapper<Binding> implements KeyWrapper<Binding> {
  readonly #client: KMSClient;
  readonly #keyArn: string;
  readonly #purpose: KmsKeyPurpose<Binding>;

  constructor(options: KmsKeyWrapperOptions, purpose: KmsKeyPurpose<Binding>, client?: KMSClient) {
    this.#purpose = purpose;
    this.#keyArn = options.keyArn;
    // AWS default credential chain, which in a deployed stack resolves to the instance role: the
    // configuration refuses AWS key, profile and endpoint variables with `kms`.
    this.#client =
      client ??
      new KMSClient({
        region: options.region,
        // Worst case about 6 s before a data operation fails (2 attempts of 1 s connect + 2 s request).
        maxAttempts: 2,
        requestHandler: { connectionTimeout: 1_000, requestTimeout: 2_000 },
      });
  }

  /**
   * Start-up check: the key exists, is enabled, is a symmetric encrypt/decrypt key in the
   * configured region, customer managed, single-Region, with key material made by KMS, and a fresh random key wraps and unwraps (proves kms:Encrypt and
   * kms:Decrypt with the encryption context). Throws `KeyWrapperMisconfiguredError`.
   */
  async verify(): Promise<void> {
    let metadata;
    try {
      metadata = (await this.#client.send(new DescribeKeyCommand({ KeyId: this.#keyArn })))
        .KeyMetadata;
    } catch (error) {
      throw new KeyWrapperMisconfiguredError(
        `${this.#purpose.label} KMS key is not reachable (${describe(error)})`,
      );
    }
    const problems = [
      ...(metadata?.Arn === this.#keyArn ? [] : ['ARN does not match']),
      ...(metadata?.KeyState === 'Enabled' ? [] : [`state is ${metadata?.KeyState ?? 'unknown'}`]),
      ...(metadata?.KeyUsage === 'ENCRYPT_DECRYPT' ? [] : ['usage is not ENCRYPT_DECRYPT']),
      ...(metadata?.KeySpec === 'SYMMETRIC_DEFAULT' ? [] : ['spec is not SYMMETRIC_DEFAULT']),
      ...(metadata?.KeyManager === 'CUSTOMER' ? [] : ['manager is not CUSTOMER']),
      ...(metadata?.Origin === 'AWS_KMS' ? [] : ['origin is not AWS_KMS']),
      ...(metadata?.MultiRegion === false ? [] : ['key is not single-Region']),
    ];
    if (problems.length > 0) {
      throw new KeyWrapperMisconfiguredError(
        `${this.#purpose.label} KMS key is not usable: ${problems.join(', ')}`,
      );
    }
    const { probe } = this.#purpose;
    const dataKey = randomBytes(DATA_KEY_BYTES);
    try {
      const back = await this.unwrap(probe, await this.wrap(probe, dataKey));
      const same = Buffer.from(back).equals(dataKey);
      back.fill(0);
      if (!same) throw new Error('round trip differs');
    } catch (error) {
      throw new KeyWrapperMisconfiguredError(
        `${this.#purpose.label} KMS key failed the wrap/unwrap check (${describe(error)})`,
      );
    } finally {
      dataKey.fill(0);
    }
  }

  async wrap(binding: Binding, dataKey: Uint8Array): Promise<WrappedKey> {
    if (dataKey.length !== DATA_KEY_BYTES) throw new TypeError('A data key is 32 bytes');
    let blob: Uint8Array | undefined;
    let keyId: string | undefined;
    try {
      const out = await this.#client.send(
        new EncryptCommand({
          KeyId: this.#keyArn,
          Plaintext: dataKey,
          EncryptionContext: this.#purpose.contextOf(binding),
        }),
      );
      blob = out.CiphertextBlob;
      keyId = out.KeyId;
    } catch (error) {
      throw new KeyWrapperUnavailableError('wrap', describe(error));
    }
    if (blob === undefined || blob.length === 0 || keyId !== this.#keyArn) {
      throw new KeyWrapperUnavailableError('wrap', 'unexpected answer');
    }
    const wrappedKey = `${FORMAT}.${Buffer.from(blob).toString('base64url')}`;
    if (wrappedKey.length > WRAPPED_KEY_MAX_CHARS) {
      throw new KeyWrapperUnavailableError('wrap', 'wrapped key too long');
    }
    return { wrappedKey, wrappingKeyId: this.#keyArn };
  }

  async unwrap(binding: Binding, wrapped: WrappedKey): Promise<Uint8Array> {
    const prefix = `${FORMAT}.`;
    const encoded = wrapped.wrappedKey.slice(prefix.length);
    if (
      wrapped.wrappingKeyId !== this.#keyArn ||
      !wrapped.wrappedKey.startsWith(prefix) ||
      !BASE64URL.test(encoded)
    ) {
      throw new SubjectKeyIntegrityError('unwrap');
    }
    let plain: Uint8Array | undefined;
    let keyId: string | undefined;
    try {
      const out = await this.#client.send(
        new DecryptCommand({
          KeyId: this.#keyArn,
          CiphertextBlob: Buffer.from(encoded, 'base64url'),
          EncryptionContext: this.#purpose.contextOf(binding),
        }),
      );
      plain = out.Plaintext;
      keyId = out.KeyId;
    } catch (error) {
      // The cause is dropped from integrity failures: it may echo input.
      // By name as well: a second copy of the SDK would fail `instanceof`.
      if (error instanceof Error && INTEGRITY_FAILURES.has(error.name)) {
        throw new SubjectKeyIntegrityError('unwrap');
      }
      throw new KeyWrapperUnavailableError('unwrap', describe(error));
    }
    if (plain?.length !== DATA_KEY_BYTES || keyId !== this.#keyArn) {
      plain?.fill(0);
      throw new SubjectKeyIntegrityError('unwrap');
    }
    return plain;
  }
}

/** The wrapping key of subject keys: {@link KmsDataKeyWrapper} with the subject-key purpose. */
export class KmsKeyWrapper extends KmsDataKeyWrapper<KeyBinding> {
  constructor(options: KmsKeyWrapperOptions, client?: KMSClient) {
    super(options, SUBJECT_KEY_PURPOSE, client);
  }
}

/** An error's name only: an AWS message may carry request details, never needed here. */
const describe = (error: unknown): string =>
  error instanceof Error && /^[A-Za-z0-9_.-]{1,80}$/.test(error.name) ? error.name : 'error';
