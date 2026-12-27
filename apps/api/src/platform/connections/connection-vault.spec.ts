import {
  DecryptCommand,
  DescribeKeyCommand,
  EncryptCommand,
  type EncryptCommandInput,
  KMSClient,
} from '@aws-sdk/client-kms';
import { mockClient } from 'aws-sdk-client-mock';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { format, inspect } from 'node:util';
import { parseId, parseMarketId } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import type { AppConfig } from '../config/app-config';
import {
  KeyWrapperMisconfiguredError,
  KeyWrapperUnavailableError,
} from '../subject-keys/kms-key-wrapper';
import { connectionKeyWrapperFor } from './connection-key-wrapper';
import {
  ConnectionCatalogue,
  connectionHints,
  connectionIssues,
  type ConnectionService,
} from './connection-service';
import { ConnectionValues } from './connection-values';
import {
  ConnectionUnreadableError,
  ConnectionVault,
  ConnectionVaultUnavailableError,
} from './connection-vault';
import { FileKeyWrapper } from './file-key-wrapper';
import { CONNECTION_SERVICES } from './services';

// How a saved key is sealed (ADR-0080 decisions 1 to 3): what it is bound to, which wrapping key may
// keep it, and that neither an error nor the object that carries a key shows it.

const market = (code: string): MarketId => {
  const parsed = parseMarketId(code);
  if (!parsed.ok) throw new Error('bad market');
  return parsed.value;
};
const [AU, ZZ] = [market('AU'), market('ZZ')];
const setId = (n: number): Id<'ServiceConnectionValue'> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<'ServiceConnectionValue'>;
};
const KEY = 'live-0123456789-secret';
const PAY: ConnectionService = {
  code: 'pay',
  scope: 'market',
  fields: [
    { code: 'key', kind: 'secret', pattern: /^[a-z0-9-]+$/ },
    { code: 'word', kind: 'password', pattern: /^\S+$/ },
  ],
  highRisk: ({ key }) => key!.startsWith('live-'),
  serverValues: () => null,
};
const SITE: ConnectionService = { ...PAY, code: 'pay-site', scope: 'site' };
const VALUES = { key: 'test-0123456789-secret', word: 'a-long-password' };

const vault = () => new ConnectionVault(new FileKeyWrapper(randomBytes(32)), 'kms');

describe('ConnectionVault', () => {
  it('opens what it sealed, and nothing of the values is in what it stores', async () => {
    const one = vault();
    const sealed = await one.seal(PAY, AU, setId(1), VALUES);
    await expect(one.open(PAY, AU, setId(1), sealed)).resolves.toEqual(VALUES);
    for (const value of Object.values(VALUES)) {
      expect(JSON.stringify(sealed)).not.toContain(value);
      expect(JSON.stringify(sealed)).not.toContain(Buffer.from(value).toString('base64url'));
    }
    // A fresh data key and nonce each time.
    const again = await one.seal(PAY, AU, setId(1), VALUES);
    expect(again.fields.key).not.toBe(sealed.fields.key);
    expect(again.wrappedKey).not.toBe(sealed.wrappedKey);
  });

  it('opens only for its Market, service, set and field, and only whole', async () => {
    const one = vault();
    const sealed = await one.seal(PAY, AU, setId(1), VALUES);
    const { key, word } = sealed.fields;
    const moved = [
      () => one.open(PAY, ZZ, setId(1), sealed),
      () => one.open(PAY, AU, setId(2), sealed),
      () => one.open({ ...PAY, code: 'other' }, AU, setId(1), sealed),
      () => one.open(PAY, AU, setId(1), { ...sealed, fields: { key: word!, word: key! } }),
      () => one.open(PAY, AU, setId(1), { ...sealed, fields: { key: key! } }),
      () => one.open(PAY, AU, setId(1), { ...sealed, fields: { key: key!, word: `${word}A` } }),
      () => vault().open(PAY, AU, setId(1), sealed),
      () => new ConnectionVault(null, 'none').open(PAY, AU, setId(1), sealed),
    ];
    for (const open of moved) await expect(open()).rejects.toThrow(ConnectionUnreadableError);
  });

  it('binds a shared service to the whole site, not to the Market that holds the row', async () => {
    const one = vault();
    const sealed = await one.seal(SITE, AU, setId(1), VALUES);
    await expect(one.open(SITE, ZZ, setId(1), sealed)).resolves.toEqual(VALUES);
  });

  it('refuses a high-risk value where the wrapping key is a file, and every value without one', async () => {
    const file = new ConnectionVault(new FileKeyWrapper(randomBytes(32)), 'file');
    const none = new ConnectionVault(null, 'none');
    const live = { ...VALUES, key: KEY };
    expect(file.refusal(PAY, VALUES)).toBeNull();
    expect(file.refusal(PAY, live)).toBe('high-risk');
    expect(vault().refusal(PAY, live)).toBeNull();
    expect(none.refusal(PAY, VALUES)).toBe('no-key');
    await expect(file.seal(PAY, AU, setId(1), live)).rejects.toThrow(
      ConnectionVaultUnavailableError,
    );
    await expect(none.seal(PAY, AU, setId(1), VALUES)).rejects.toThrow(
      ConnectionVaultUnavailableError,
    );
  });

  it('tells a key service that does not answer from a set that cannot be opened, without the cause', async () => {
    const real = new FileKeyWrapper(randomBytes(32));
    let down = false;
    const failing = () => Promise.reject(new KeyWrapperUnavailableError('unwrap', KEY));
    const one = new ConnectionVault(
      {
        wrap: (binding, key) => (down ? failing() : real.wrap(binding, key)),
        unwrap: (binding, wrapped) => (down ? failing() : real.unwrap(binding, wrapped)),
      },
      'kms',
    );
    const sealed = await one.seal(PAY, AU, setId(1), VALUES);
    down = true;
    for (const attempt of [
      () => one.open(PAY, AU, setId(1), sealed),
      () => one.seal(PAY, AU, setId(1), VALUES),
    ]) {
      const error: unknown = await attempt().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ConnectionVaultUnavailableError);
      expect(inspect(error, { depth: 5 })).not.toContain(KEY);
    }
  });
});

describe('the wrapping key of the configuration', () => {
  const explicit = { nodeEnv: 'test', nodeEnvExplicit: true } as const;
  const folder = mkdtempSync(path.join(tmpdir(), 'connection-key-'));
  const file = (name: string, text: string, mode = 0o600) => {
    const at = path.join(folder, name);
    writeFileSync(at, text);
    chmodSync(at, mode);
    return at;
  };
  const good = () => file('good.txt', `${randomBytes(32).toString('base64url')}\n`);

  it('is none, or the file, whose data keys survive a restart', async () => {
    await expect(
      connectionKeyWrapperFor({ ...explicit, connectionKeyWrapper: { driver: 'none' } }),
    ).resolves.toBeNull();
    const config = {
      ...explicit,
      connectionKeyWrapper: { driver: 'file', path: good() },
    } as const;
    const binding = { holder: 'AU', service: 'pay', valueId: setId(1) };
    const wrapped = await (await connectionKeyWrapperFor(config))!.wrap(binding, randomBytes(32));
    const after = (await connectionKeyWrapperFor(config))!;
    await expect(after.unwrap(binding, wrapped)).resolves.toHaveLength(32);
    await expect(after.unwrap({ ...binding, holder: 'ZZ' }, wrapped)).rejects.toThrow();
  });

  it('refuses production, an environment nobody named, and a file that is missing, open or wrong', () => {
    const content = 'not-a-key-but-secret';
    const cases: [string, Pick<AppConfig, 'nodeEnv' | 'nodeEnvExplicit'>][] = [
      [good(), { nodeEnv: 'production', nodeEnvExplicit: true }],
      [good(), { nodeEnv: 'development', nodeEnvExplicit: false }],
      [path.join(folder, 'missing.txt'), explicit],
      [file('wrong.txt', content), explicit],
      [file('open.txt', randomBytes(32).toString('base64url'), 0o644), explicit],
    ];
    for (const [at, env] of cases) {
      let error: unknown;
      try {
        FileKeyWrapper.fromFile(at, env);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(KeyWrapperMisconfiguredError);
      expect(inspect(error)).not.toContain(content);
    }
  });

  it('checks the KMS key at start and names this purpose and the set in its context', async () => {
    const keyArn =
      'arn:aws:kms:ap-southeast-2:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab';
    const kms = mockClient(KMSClient);
    const config = {
      ...explicit,
      connectionKeyWrapper: { driver: 'kms', keyArn, region: 'ap-southeast-2' },
    } as const;
    const client = new KMSClient({ region: 'ap-southeast-2' });
    kms
      .on(DescribeKeyCommand)
      .rejects(Object.assign(new Error('x'), { name: 'NotFoundException' }));
    await expect(connectionKeyWrapperFor(config, client)).rejects.toThrow(
      KeyWrapperMisconfiguredError,
    );
    kms.reset();
    kms.on(DescribeKeyCommand).resolves({
      KeyMetadata: {
        KeyId: 'k',
        Arn: keyArn,
        KeyState: 'Enabled',
        KeyUsage: 'ENCRYPT_DECRYPT',
        KeySpec: 'SYMMETRIC_DEFAULT',
        KeyManager: 'CUSTOMER',
        Origin: 'AWS_KMS',
        MultiRegion: false,
      },
    });
    const kept = new Map<string, Uint8Array>();
    kms.on(EncryptCommand).callsFake((input: EncryptCommandInput) => {
      const blob = randomBytes(16);
      // A copy: the vault wipes the data key after use.
      kept.set(blob.toString('hex'), Uint8Array.from(input.Plaintext!));
      return { KeyId: input.KeyId, CiphertextBlob: blob };
    });
    kms.on(DecryptCommand).callsFake((input: { CiphertextBlob: Uint8Array; KeyId: string }) => ({
      KeyId: input.KeyId,
      Plaintext: kept.get(Buffer.from(input.CiphertextBlob).toString('hex')),
      EncryptionAlgorithm: 'SYMMETRIC_DEFAULT',
    }));
    const one = new ConnectionVault(await connectionKeyWrapperFor(config, client), 'kms');
    const sealed = await one.seal(PAY, AU, setId(1), VALUES);
    await expect(one.open(PAY, AU, setId(1), sealed)).resolves.toEqual(VALUES);
    const contexts = kms
      .commandCalls(EncryptCommand)
      .map((call) => call.args[0].input.EncryptionContext);
    expect(contexts).toHaveLength(2);
    expect(contexts.every((one) => one!['mondapac:purpose'] === 'connection-key-wrap.v1')).toBe(
      true,
    );
    expect(contexts[1]).toEqual({
      'mondapac:purpose': 'connection-key-wrap.v1',
      'mondapac:holder': 'AU',
      'mondapac:service': 'pay',
      'mondapac:value': setId(1),
    });
    kms.restore();
  });
});

describe('ConnectionValues', () => {
  it('gives a value to get() only', () => {
    const values = new ConnectionValues(VALUES);
    expect(values.get('key')).toBe(VALUES.key);
    expect(() => values.get('none')).toThrow('no such field');
    const shown = [
      JSON.stringify({ values }),
      inspect({ values }, { depth: 9, showHidden: true }),
      String(values),
      format('%o %j %s', values, values, values),
      JSON.stringify({ ...values }),
      JSON.stringify(Object.entries(values)),
    ].join('\n');
    for (const value of Object.values(VALUES)) expect(shown).not.toContain(value);
  });
});

describe('the declared services', () => {
  it('are declared well, and a mistake stops the start', () => {
    expect(new ConnectionCatalogue(CONNECTION_SERVICES).list()).toEqual(CONNECTION_SERVICES);
    for (const services of [
      [PAY, PAY],
      [{ ...PAY, code: 'Pay' }],
      [{ ...PAY, fields: [] }],
      [{ ...PAY, fields: [PAY.fields[0]!, PAY.fields[0]!] }],
      // It must answer, and there is nothing to ask it.
      [{ ...PAY, probe: undefined, mustAnswer: true as const }],
      // Its secret from before the change would count on while the new account waits.
      [
        {
          ...PAY,
          fields: PAY.fields.map((field) => ({ ...field, webhook: true as const })),
          accountConfirmation: true as const,
        },
      ],
    ]) {
      expect(() => new ConnectionCatalogue(services)).toThrow('not declared well');
    }
  });

  it('answers issues by field and code only, and shows four characters of a long value at most', () => {
    expect(connectionIssues(PAY, { key: 'Has Space', word: '' })).toEqual([
      { path: 'key', code: 'format' },
      { path: 'word', code: 'required' },
    ]);
    expect(connectionIssues(PAY, { key: 'a'.repeat(4097), word: 'x' })).toEqual([
      { path: 'key', code: 'too-long' },
    ]);
    // A name of the object prototype is not a value.
    expect(
      connectionIssues({ ...PAY, fields: [{ ...PAY.fields[0]!, code: 'constructor' }] }, {}),
    ).toEqual([{ path: 'constructor', code: 'required' }]);
    expect(connectionHints(PAY, VALUES)).toEqual({ key: 'cret', word: null });
    expect(connectionHints(PAY, { key: 'short-one', word: 'x' })).toEqual({
      key: null,
      word: null,
    });
  });

  it('ABN Lookup takes a GUID only, and reads the server value of its own Market', () => {
    const abn = CONNECTION_SERVICES.find(({ code }) => code === 'abn-lookup');
    const guid = '01234567-89ab-cdef-0123-456789abcdef';
    expect(connectionIssues(abn!, { guid })).toEqual([]);
    for (const wrong of [`${guid}\n`, ` ${guid}`, guid.slice(1), `${guid}/..`]) {
      expect(connectionIssues(abn!, { guid: wrong })).toEqual([{ path: 'guid', code: 'format' }]);
    }
    const config = { abrLookup: { accessKeys: { AU: guid } } } as unknown as AppConfig;
    expect(abn!.serverValues(config, AU)).toEqual({ guid });
    expect(abn!.serverValues(config, ZZ)).toBeNull();
  });
});
