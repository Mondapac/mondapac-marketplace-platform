import { Global, Module } from '@nestjs/common';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { HostedMarketContexts } from '../languages/hosted-market-contexts';
import { PersistenceModule } from '../persistence/persistence.module';
import { UNIT_OF_WORK, type UnitOfWork } from '../unit-of-work/unit-of-work';
import { CONNECTION_FETCH, ConnectionTester, type ConnectionFetch } from './connection-check';
import { connectionKeyWrapperFor } from './connection-key-wrapper';
import { ConnectionCatalogue } from './connection-service';
import { CONNECTION_STORE, type ConnectionStore } from './connection-store';
import { ConnectionVault } from './connection-vault';
import { CONNECTIONS } from './connections';
import { LiveConnections } from './live-connections';
import { CONNECTION_SERVICES } from './services';

/**
 * The keys of outside services (ADR-0080). Global. An adapter injects {@link CONNECTIONS}; the vault and
 * the live snapshot are exported for `settings`, whose use cases own the Connections page (dependency-cruiser
 * rule `connections-only-through-the-port`).
 */
@Global()
@Module({
  providers: [
    HostedMarketContexts,
    PersistenceModule.connectionStore(),
    {
      provide: ConnectionCatalogue,
      useFactory: () => new ConnectionCatalogue(CONNECTION_SERVICES),
    },
    {
      provide: ConnectionVault,
      inject: [APP_CONFIG],
      useFactory: async (config: AppConfig) =>
        new ConnectionVault(
          await connectionKeyWrapperFor(config),
          config.connectionKeyWrapper.driver,
        ),
    },
    {
      provide: LiveConnections,
      inject: [
        ConnectionCatalogue,
        CONNECTION_STORE,
        ConnectionVault,
        UNIT_OF_WORK,
        HostedMarketContexts,
        APP_CONFIG,
      ],
      useFactory: (
        catalogue: ConnectionCatalogue,
        store: ConnectionStore,
        vault: ConnectionVault,
        unitOfWork: UnitOfWork,
        hosted: HostedMarketContexts,
        config: AppConfig,
      ) => new LiveConnections({ catalogue, store, vault, unitOfWork, hosted, config }),
    },
    {
      provide: CONNECTION_FETCH,
      useValue: ((url, init) => fetch(url, init)) satisfies ConnectionFetch,
    },
    {
      provide: ConnectionTester,
      inject: [CONNECTION_FETCH, APP_CONFIG],
      useFactory: (fetchImpl: ConnectionFetch, config: AppConfig) =>
        new ConnectionTester(fetchImpl, config),
    },
    { provide: CONNECTIONS, useExisting: LiveConnections },
  ],
  exports: [CONNECTIONS, ConnectionCatalogue, ConnectionTester, ConnectionVault, LiveConnections],
})
export class ConnectionsModule {}
