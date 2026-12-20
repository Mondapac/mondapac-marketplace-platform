import {
  DecryptCommand,
  type DecryptCommandInput,
  DescribeKeyCommand,
  EncryptCommand,
  type EncryptCommandInput,
  IncorrectKeyException,
  InvalidCiphertextException,
  KMSClient,
  KMSInvalidStateException,
} from '@aws-sdk/client-kms';
import { mockClient } from 'aws-sdk-client-mock';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { KeyBinding } from './key-wrapper';
import {
  KeyWrapperMisconfiguredError,
  KeyWrapperUnavailableError,
  KmsKeyWrapper,
} from './kms-key-wrapper';
import { SubjectKeyIntegrityError } from './subject-key-service';

const REGION = 'ap-southeast-2';
const ARN = `arn:aws:kms:${REGION}:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab`;
const OTHER_ARN = `arn:aws:kms:${REGION}:111122223333:key/0000abcd-12ab-34cd-56ef-1234567890ab`;
const AU: KeyBinding = { marketId: 'AU', subjectId: 'subject-1', keyVersion: 1 };
const ZZ: KeyBinding = { marketId: 'ZZ', subjectId: 'subject-1', keyVersion: 1 };

const kms = mockClient(KMSClient);
/** The Decrypt requests sent (commandCalls does not type DecryptCommand in this mock version). */
const decrypts = () =>
  kms
    .calls()
    .map((call) => call.args[0] as unknown)
    .filter((command): command is DecryptCommand => command instanceof DecryptCommand);
const make = () =>
  new KmsKeyWrapper({ keyArn: ARN, region: REGION }, new KMSClient({ region: REGION }));
const enabledKey = {
  KeyMetadata: {
    KeyId: 'k',
    Arn: ARN,
    KeyState: 'Enabled' as const,
    KeyUsage: 'ENCRYPT_DECRYPT' as const,
    KeySpec: 'SYMMETRIC_DEFAULT' as const,
    KeyManager: 'CUSTOMER' as const,
    Origin: 'AWS_KMS' as const,
    MultiRegion: false,
  },
};

/**
 * A stand-in of KMS that, like KMS, authenticates the encryption context and the key: AES-GCM
 * under a per-test secret, with the key ARN and the sorted context as additional data.
 */
function fakeKms(): void {
  const secret = randomBytes(32);
  const aad = (keyId: string, context: Record<string, string> | undefined) =>
    Buffer.from(JSON.stringify([keyId, Object.entries(context ?? {}).sort()]));
  kms.on(EncryptCommand).callsFake((input: EncryptCommandInput) => {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', secret, nonce);
    cipher.setAAD(aad(input.KeyId ?? '', input.EncryptionContext));
    const body = Buffer.concat([
      cipher.update(input.Plaintext ?? new Uint8Array()),
      cipher.final(),
    ]);
    return {
      KeyId: input.KeyId,
      CiphertextBlob: Buffer.concat([nonce, body, cipher.getAuthTag()]),
    };
  });
  kms.on(DecryptCommand).callsFake((input: DecryptCommandInput) => {
    const blob = Buffer.from(input.CiphertextBlob ?? new Uint8Array());
    try {
      const decipher = createDecipheriv('aes-256-gcm', secret, blob.subarray(0, 12));
      decipher.setAAD(aad(input.KeyId ?? '', input.EncryptionContext));
      decipher.setAuthTag(blob.subarray(blob.length - 16));
      const plain = Buffer.concat([
        decipher.update(blob.subarray(12, blob.length - 16)),
        decipher.final(),
      ]);
      return { KeyId: input.KeyId, Plaintext: plain };
    } catch {
      throw new InvalidCiphertextException({ message: 'invalid', $metadata: {} });
    }
  });
}

describe('KmsKeyWrapper (platform-foundations design 4 row 10)', () => {
  beforeEach(() => {
    kms.reset();
    fakeKms();
  });
  afterAll(() => kms.restore());

  it('wraps and unwraps a data key, keyed by the key ARN, in the kms1 format', async () => {
    const wrapper = make();
    const dataKey = randomBytes(32);
    const wrapped = await wrapper.wrap(AU, dataKey);

    expect(wrapped.wrappingKeyId).toBe(ARN);
    expect(wrapped.wrappedKey).toMatch(/^kms1\.[A-Za-z0-9_-]+$/);
    expect(wrapped.wrappedKey.length).toBeLessThanOrEqual(1024);
    expect(wrapped.wrappedKey).not.toContain(dataKey.toString('base64url'));
    expect(Buffer.from(await wrapper.unwrap(AU, wrapped)).equals(dataKey)).toBe(true);
  });

  it('pins the key and binds the Market, subject and key version in the encryption context', async () => {
    const wrapper = make();
    await wrapper.unwrap(AU, await wrapper.wrap(AU, randomBytes(32)));

    const context = {
      'mondapac:purpose': 'subject-key-wrap.v1',
      'mondapac:market': 'AU',
      'mondapac:subject': 'subject-1',
      'mondapac:key-version': '1',
    };
    expect(kms.commandCalls(EncryptCommand)[0]?.args[0].input).toMatchObject({
      KeyId: ARN,
      EncryptionContext: context,
    });
    expect(decrypts()[0]?.input).toMatchObject({
      KeyId: ARN,
      EncryptionContext: context,
    });
  });

  it.each([
    ['another Market', ZZ],
    ['another subject', { ...AU, subjectId: 'subject-2' }],
    ['another key version', { ...AU, keyVersion: 2 }],
  ])('refuses a wrapped key moved to %s, as an integrity failure', async (_label, other) => {
    const wrapper = make();
    const wrapped = await wrapper.wrap(AU, randomBytes(32));
    await expect(wrapper.unwrap(other, wrapped)).rejects.toThrow(SubjectKeyIntegrityError);
  });

  it.each([
    ['a local stand-in key', { wrappedKey: 'lw1.AAAA', wrappingKeyId: 'local-stand-in-1' }],
    ['another KMS key', { wrappedKey: 'kms1.AAAA', wrappingKeyId: OTHER_ARN }],
    ['an unknown format', { wrappedKey: 'kms2.AAAA', wrappingKeyId: ARN }],
    ['a non-base64url body', { wrappedKey: 'kms1.AA+/', wrappingKeyId: ARN }],
  ])('refuses %s without calling KMS', async (_label, wrapped) => {
    await expect(make().unwrap(AU, wrapped)).rejects.toThrow(SubjectKeyIntegrityError);
    expect(decrypts()).toHaveLength(0);
  });

  it('maps a tampered blob and a wrong-key answer to integrity errors', async () => {
    const wrapper = make();
    const wrapped = await wrapper.wrap(AU, randomBytes(32));
    const tampered = { ...wrapped, wrappedKey: `${wrapped.wrappedKey.slice(0, -2)}AA` };
    await expect(wrapper.unwrap(AU, tampered)).rejects.toThrow(SubjectKeyIntegrityError);

    kms.on(DecryptCommand).rejects(new IncorrectKeyException({ message: 'x', $metadata: {} }));
    await expect(wrapper.unwrap(AU, wrapped)).rejects.toThrow(SubjectKeyIntegrityError);

    // An error of another SDK copy (no shared class) is still matched by its name.
    kms
      .on(DecryptCommand)
      .rejects(Object.assign(new Error('x'), { name: 'InvalidCiphertextException' }));
    await expect(wrapper.unwrap(AU, wrapped)).rejects.toThrow(SubjectKeyIntegrityError);
  });

  it('refuses a decrypt answer of the wrong size or another key', async () => {
    const wrapper = make();
    const wrapped = await wrapper.wrap(AU, randomBytes(32));
    kms.on(DecryptCommand).resolves({ KeyId: ARN, Plaintext: randomBytes(16) });
    await expect(wrapper.unwrap(AU, wrapped)).rejects.toThrow(SubjectKeyIntegrityError);
    kms.on(DecryptCommand).resolves({ KeyId: OTHER_ARN, Plaintext: randomBytes(32) });
    await expect(wrapper.unwrap(AU, wrapped)).rejects.toThrow(SubjectKeyIntegrityError);
  });

  it('reports KMS outages as unavailable, never as an integrity failure or an erasure', async () => {
    const wrapper = make();
    const wrapped = await wrapper.wrap(AU, randomBytes(32));
    kms
      .on(DecryptCommand)
      .rejects(new KMSInvalidStateException({ message: 'disabled', $metadata: {} }));
    const unwrap = wrapper.unwrap(AU, wrapped);
    await expect(unwrap).rejects.toThrow(KeyWrapperUnavailableError);
    await expect(unwrap).rejects.toThrow('KMSInvalidStateException');

    kms.on(EncryptCommand).rejects(Object.assign(new Error('socket'), { name: 'TimeoutError' }));
    await expect(wrapper.wrap(AU, randomBytes(32))).rejects.toThrow(KeyWrapperUnavailableError);
  });

  it('never puts the data key or an AWS message in an error', async () => {
    const dataKey = randomBytes(32);
    kms.on(EncryptCommand).rejects(
      Object.assign(new Error(`echo ${dataKey.toString('base64')}`), {
        name: 'ThrottlingException',
      }),
    );
    const error = (await make()
      .wrap(AU, dataKey)
      .catch((e: unknown) => e)) as Error;
    expect(error.message).toContain('ThrottlingException');
    expect(error.message).not.toContain(dataKey.toString('base64'));
    expect(error.message).not.toContain('echo');
  });

  it('refuses a data key that is not 32 bytes', async () => {
    await expect(make().wrap(AU, randomBytes(16))).rejects.toThrow(TypeError);
    expect(kms.commandCalls(EncryptCommand)).toHaveLength(0);
  });

  describe('verify', () => {
    it('passes for an enabled symmetric key that round-trips', async () => {
      kms.on(DescribeKeyCommand).resolves(enabledKey);
      await expect(make().verify()).resolves.toBeUndefined();
      expect(kms.commandCalls(EncryptCommand)).toHaveLength(1);
      expect(decrypts()).toHaveLength(1);
    });

    it('refuses an unreachable key', async () => {
      kms
        .on(DescribeKeyCommand)
        .rejects(Object.assign(new Error('x'), { name: 'NotFoundException' }));
      await expect(make().verify()).rejects.toThrow(KeyWrapperMisconfiguredError);
    });

    it.each([
      ['a disabled key', { KeyState: 'Disabled' as const }, 'state is Disabled'],
      ['a key pending deletion', { KeyState: 'PendingDeletion' as const }, 'PendingDeletion'],
      ['a signing key', { KeyUsage: 'SIGN_VERIFY' as const }, 'ENCRYPT_DECRYPT'],
      ['an asymmetric key', { KeySpec: 'RSA_2048' as const }, 'SYMMETRIC_DEFAULT'],
      ['another key', { Arn: OTHER_ARN }, 'ARN does not match'],
      ['an AWS managed key', { KeyManager: 'AWS' as const }, 'manager is not CUSTOMER'],
      ['imported key material', { Origin: 'EXTERNAL' as const }, 'origin is not AWS_KMS'],
      ['a multi-Region key', { MultiRegion: true }, 'single-Region'],
    ])('refuses %s', async (_label, change, message) => {
      kms
        .on(DescribeKeyCommand)
        .resolves({ KeyMetadata: { ...enabledKey.KeyMetadata, ...change } });
      await expect(make().verify()).rejects.toThrow(message);
    });

    it('refuses a key the role may describe but not use', async () => {
      kms.on(DescribeKeyCommand).resolves(enabledKey);
      kms
        .on(EncryptCommand)
        .rejects(Object.assign(new Error('x'), { name: 'AccessDeniedException' }));
      await expect(make().verify()).rejects.toThrow(KeyWrapperMisconfiguredError);
    });
  });
});
