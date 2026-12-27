import type { ConnectionService } from '../connection-service';
import { ABN_LOOKUP_CONNECTION } from './abn-lookup';
import { AUSPOST_CONNECTION } from './auspost';
import { DOORDASH_DRIVE_CONNECTION } from './doordash-drive';
import { MONDAPAC_DRIVE_CONNECTION } from './mondapac-drive';
import { STRIPE_CONNECTION, STRIPE_WEBHOOKS_CONNECTION } from './stripe';
import { UBER_DIRECT_CONNECTION } from './uber-direct';
import { ZOOM2U_CONNECTION } from './zoom2u';

/** Every service an admin may keep keys for, in the order the page lists them. */
export const CONNECTION_SERVICES: readonly ConnectionService[] = [
  ABN_LOOKUP_CONNECTION,
  STRIPE_CONNECTION,
  STRIPE_WEBHOOKS_CONNECTION,
  MONDAPAC_DRIVE_CONNECTION,
  UBER_DIRECT_CONNECTION,
  ZOOM2U_CONNECTION,
  DOORDASH_DRIVE_CONNECTION,
  AUSPOST_CONNECTION,
];
