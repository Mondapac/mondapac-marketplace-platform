import type { ConnectionService } from '../connection-service';
import { AMAZON_SES_CONNECTION } from './amazon-ses';
import { ABN_LOOKUP_CONNECTION } from './abn-lookup';

/** Every service an admin may keep keys for, in the order the page lists them. */
export const CONNECTION_SERVICES: readonly ConnectionService[] = [
  ABN_LOOKUP_CONNECTION,
  AMAZON_SES_CONNECTION,
];
