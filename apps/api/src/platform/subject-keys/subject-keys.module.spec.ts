import { err, ok } from '@mondapac/shared-kernel';
import { DescribeKeyCommand, KMSClient } from '@aws-sdk/client-kms';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { mockClient } from 'aws-sdk-client-mock';
import { marketOf } from '../../../test/db/persistence-support';
import type { AppConfig } from '../config/app-config';
import { KEY_WRAPPER } from './key-wrapper';
import { SUBJECT_KEY_SERVICE } from './subject-key-service';
import { SubjectKeyAdoption } from './subject-key-adoption';
import {
  SUBJECT_KEY_OPERATOR_COMMANDS,
  SUBJECT_KEY_OPERATOR_USAGE,
} from './subject-key-operator-commands';
import { SUBJECT_KEY_REWRAP_STORE, SUBJECT_KEY_STORE } from './subject-key-store';
import { KeyWrapperMisconfiguredError } from './kms-key-wrapper';
import { LocalKeyWrapper } from './local-key-wrapper';
import { keyWrapperFor, SubjectKeysModule } from './subject-keys.module';

const KEY_ARN = 'arn:aws:kms:ap-southeast-2:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab';

describe('SubjectKeysModule (platform-foundations design 4, row 13)', () => {
  it('exports the service only: never the key store or the wrapper', () => {
    const providers = (
      Reflect.getMetadata(MODULE_METADATA.PROVIDERS, SubjectKeysModule) as { provide: unknown }[]
    ).map((provider) => provider.provide);

    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, SubjectKeysModule)).toEqual([
      SUBJECT_KEY_SERVICE,
    ]);
    expect(providers).toEqual([
      SUBJECT_KEY_STORE,
      KEY_WRAPPER,
      SUBJECT_KEY_SERVICE,
      SUBJECT_KEY_REWRAP_STORE,
      SubjectKeyAdoption,
    ]);
  });
});

describe('the takeover of a prepared database (ADR-0083)', () => {
  const adoptionWith = (keyWrapper: AppConfig['keyWrapper']) => {
    const provider = (
      Reflect.getMetadata(MODULE_METADATA.PROVIDERS, SubjectKeysModule) as {
        provide: unknown;
        useFactory: (...deps: unknown[]) => SubjectKeyAdoption;
      }[]
    ).find(({ provide }) => provide === SubjectKeyAdoption)!;
    const live = jest.fn().mockResolvedValue([{ wrappingKeyId: KEY_ARN }]);
    return provider.useFactory({ live }, {}, {}, {}, { keyWrapper });
  };

  it("works with the server's own key only, never with the stand-in", async () => {
    const server = adoptionWith({ driver: 'kms', keyArn: KEY_ARN, region: 'ap-southeast-2' });
    expect(await server.execute(marketOf('AU'))).toMatchObject({ value: { already: 1 } });
    expect(await adoptionWith({ driver: 'local' }).execute(marketOf('AU'))).toMatchObject({
      error: 'subject-keys.server-key-required',
    });
  });

  it('is the operator command adopt-local-keys, with counts or a code as its answer', async () => {
    const [command] = SUBJECT_KEY_OPERATOR_COMMANDS;
    expect(command!.name).toBe('adopt-local-keys');
    expect(SUBJECT_KEY_OPERATOR_USAGE).toContain('operator adopt-local-keys --market <id>');
    const run = (answer: unknown) =>
      command!.run(
        { get: () => ({ execute: () => Promise.resolve(answer) }) } as never,
        { market: marketOf('AU') } as never,
        {} as never,
      );
    expect(await run(ok({ adopted: 2, already: 0 }))).toEqual({
      done: true,
      body: { outcome: 'complete', adopted: 2, already: 0 },
    });
    expect(await run(err('subject-keys.already-in-use'))).toEqual({
      done: false,
      body: { outcome: 'subject-keys.already-in-use' },
    });
  });
});

describe('keyWrapperFor', () => {
  const base = { nodeEnv: 'test', nodeEnvExplicit: true } as const;

  it('gives the local stand-in by default', async () => {
    const config = { ...base, keyWrapper: { driver: 'local' } } as unknown as AppConfig;
    await expect(keyWrapperFor(config)).resolves.toBeInstanceOf(LocalKeyWrapper);
  });

  it('checks the KMS key before the application starts', async () => {
    const kms = mockClient(KMSClient);
    kms
      .on(DescribeKeyCommand)
      .rejects(Object.assign(new Error('x'), { name: 'NotFoundException' }));
    const config = {
      ...base,
      keyWrapper: {
        driver: 'kms',
        keyArn: KEY_ARN,
        region: 'ap-southeast-2',
      },
    } as unknown as AppConfig;
    await expect(
      keyWrapperFor(config, new KMSClient({ region: 'ap-southeast-2' })),
    ).rejects.toThrow(KeyWrapperMisconfiguredError);
    kms.restore();
  });
});
