import { ModelGateway } from '../../src/platform/ai/model-gateway';
import type { ModelProvider } from '../../src/platform/ai/model-provider';
import type { AppConfig } from '../../src/platform/config/app-config';
import { ConnectionCatalogue } from '../../src/platform/connections/connection-service';
import { ConnectionValues } from '../../src/platform/connections/connection-values';
import type { Connections } from '../../src/platform/connections/connections';
import { CONNECTION_SERVICES } from '../../src/platform/connections/services';
import { connectionsWith } from './connections-stub';

/** The keys of outside services where the panel never held any: only the environment's (ADR-0080). */
export function serverConnections(config: AppConfig): Connections {
  const catalogue = new ConnectionCatalogue(CONNECTION_SERVICES);
  return connectionsWith((marketId, service) => {
    const values = catalogue.find(service)!.serverValues(config, marketId);
    return values === null
      ? { source: 'none', revision: 'not-set', reason: 'not-set' }
      : {
          source: 'server',
          revision: 'server',
          overlap: null,
          values: new ConnectionValues(values),
        };
  });
}

/** The model entry point with the environment's keys only, as before a panel ever held one. */
export const serverModelGateway = (config: AppConfig, provider: ModelProvider): ModelGateway =>
  new ModelGateway(config, provider, serverConnections(config));
