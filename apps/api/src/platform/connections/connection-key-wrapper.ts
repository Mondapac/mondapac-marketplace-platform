import type { KMSClient } from '@aws-sdk/client-kms';
import type { AppConfig } from '../config/app-config';
import { KmsDataKeyWrapper, type KmsKeyPurpose } from '../subject-keys/kms-key-wrapper';
import type { ConnectionKeyBinding, ConnectionKeyWrapper } from './connection-key-binding';
import { FileKeyWrapper } from './file-key-wrapper';

const CONNECTION_KEY_PURPOSE: KmsKeyPurpose<ConnectionKeyBinding> = {
  label: 'connection-key',
  contextOf: ({ holder, service, valueId }) => ({
    'mondapac:purpose': 'connection-key-wrap.v1',
    'mondapac:holder': holder,
    'mondapac:service': service,
    'mondapac:value': valueId,
  }),
  probe: {
    holder: 'start-up-probe',
    service: 'start-up-probe',
    valueId: '00000000-0000-0000-0000-000000000000',
  },
};

/**
 * The wrapping key the configuration names (`CONNECTION_KEY_WRAPPER`), or null: then nothing can be
 * saved in the panel and nothing saved before can be read. A file or a KMS key that does not work
 * stops the start.
 */
export async function connectionKeyWrapperFor(
  config: Pick<AppConfig, 'connectionKeyWrapper' | 'nodeEnv' | 'nodeEnvExplicit'>,
  client?: KMSClient,
): Promise<ConnectionKeyWrapper | null> {
  const settings = config.connectionKeyWrapper;
  if (settings.driver === 'none') return null;
  if (settings.driver === 'file') return FileKeyWrapper.fromFile(settings.path, config);
  const { keyArn, region } = settings;
  const wrapper = new KmsDataKeyWrapper({ keyArn, region }, CONNECTION_KEY_PURPOSE, client);
  await wrapper.verify();
  return wrapper;
}
