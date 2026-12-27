import type { ConnectionService } from '../connection-service';
import { ABN_LOOKUP_CONNECTION } from './abn-lookup';
import { MAPBOX_MAPS_CONNECTION } from './mapbox-maps';
import { MAPBOX_SEARCH_CONNECTION } from './mapbox-search';

/** Every service an admin may keep keys for, in the order the page lists them. */
export const CONNECTION_SERVICES: readonly ConnectionService[] = [
  ABN_LOOKUP_CONNECTION,
  MAPBOX_MAPS_CONNECTION,
  MAPBOX_SEARCH_CONNECTION,
];
