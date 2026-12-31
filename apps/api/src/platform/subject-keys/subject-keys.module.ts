import { Global, Module } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import { CLOCK } from '../clock/clock.module';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { PersistenceModule } from '../persistence/persistence.module';
import { KEY_WRAPPER, type KeyWrapper } from './key-wrapper';
import type { KMSClient } from '@aws-sdk/client-kms';
import { KmsKeyWrapper } from './kms-key-wrapper';
import { LocalKeyWrapper } from './local-key-wrapper';
import { NodeSubjectKeyService } from './node-subject-key-service';
import { SUBJECT_KEY_SERVICE } from './subject-key-service';
import { SubjectKeyAdoption } from './subject-key-adoption';
import {
  SUBJECT_KEY_REWRAP_STORE,
  SUBJECT_KEY_STORE,
  type SubjectKeyRewrapStore,
  type SubjectKeyStore,
} from './subject-key-store';
import { UNIT_OF_WORK, type UnitOfWork } from '../unit-of-work/unit-of-work';

/**
 * Chooses the wrapping key from the configuration (`SUBJECT_KEY_WRAPPER`). The KMS key is checked
 * before the application starts: a missing, disabled or unreachable key stops the process.
 */
export async function keyWrapperFor(config: AppConfig, client?: KMSClient): Promise<KeyWrapper> {
  const settings = config.keyWrapper;
  if (settings.driver === 'local') return new LocalKeyWrapper(config);
  const wrapper = new KmsKeyWrapper({ keyArn: settings.keyArn, region: settings.region }, client);
  await wrapper.verify();
  return wrapper;
}

/**
 * Subject keys (platform-foundations design 4, row 13). Global; exports the service token only.
 * The store comes from the persistence module, which implements it, and is bound here and
 * nowhere else; neither it nor the wrapper is exported. The wrapping key is AWS KMS in a deployed
 * stack (`SUBJECT_KEY_WRAPPER=kms`) and the local stand-in otherwise; the stand-in refuses
 * production, so a production start without KMS fails here rather than run with a key that
 * protects nothing.
 */
@Global()
@Module({
  providers: [
    PersistenceModule.subjectKeyStore(),
    {
      provide: KEY_WRAPPER,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => keyWrapperFor(config),
    },
    {
      provide: SUBJECT_KEY_SERVICE,
      inject: [SUBJECT_KEY_STORE, KEY_WRAPPER, CLOCK],
      useFactory: (store: SubjectKeyStore, wrapper: KeyWrapper, clock: Clock) =>
        new NodeSubjectKeyService(store, wrapper, clock),
    },
    // For the operator command only: not exported, so no module can rewrap a key.
    { provide: SUBJECT_KEY_REWRAP_STORE, useExisting: SUBJECT_KEY_STORE },
    {
      provide: SubjectKeyAdoption,
      inject: [SUBJECT_KEY_REWRAP_STORE, KEY_WRAPPER, UNIT_OF_WORK, CLOCK, APP_CONFIG],
      useFactory: (
        store: SubjectKeyRewrapStore,
        wrapper: KeyWrapper,
        unitOfWork: UnitOfWork,
        clock: Clock,
        config: AppConfig,
      ) =>
        new SubjectKeyAdoption(
          store,
          wrapper,
          unitOfWork,
          clock,
          config.keyWrapper.driver === 'kms' ? config.keyWrapper.keyArn : null,
        ),
    },
  ],
  exports: [SUBJECT_KEY_SERVICE],
})
export class SubjectKeysModule {}
