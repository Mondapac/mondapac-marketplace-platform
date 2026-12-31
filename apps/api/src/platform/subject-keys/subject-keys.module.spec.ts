import { DescribeKeyCommand, KMSClient } from '@aws-sdk/client-kms';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { mockClient } from 'aws-sdk-client-mock';
import type { AppConfig } from '../config/app-config';
import { KEY_WRAPPER } from './key-wrapper';
import { SUBJECT_KEY_SERVICE } from './subject-key-service';
import { SubjectKeyAdoption } from './subject-key-adoption';
import { SUBJECT_KEY_REWRAP_STORE, SUBJECT_KEY_STORE } from './subject-key-store';
import { KeyWrapperMisconfiguredError } from './kms-key-wrapper';
import { LocalKeyWrapper } from './local-key-wrapper';
import { keyWrapperFor, SubjectKeysModule } from './subject-keys.module';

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
        keyArn: 'arn:aws:kms:ap-southeast-2:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab',
        region: 'ap-southeast-2',
      },
    } as unknown as AppConfig;
    await expect(
      keyWrapperFor(config, new KMSClient({ region: 'ap-southeast-2' })),
    ).rejects.toThrow(KeyWrapperMisconfiguredError);
    kms.restore();
  });
});
