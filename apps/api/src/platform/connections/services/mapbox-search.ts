import type { ConnectionProbe } from '../connection-probe';
import type { ConnectionService } from '../connection-service';
import { MAPBOX_SEARCH_TOKEN } from '../../config/app-config';
import { mapboxTokenOutcome } from './mapbox-token';

const probe: ConnectionProbe = (values, ask) => mapboxTokenOutcome(values.token!, ask);

/**
 * The address search of the buyer site and of the seller setup (Mapbox Geocoding): one token, used only
 * by this API. Unlike the tokens of the maps it never reaches a browser, so it may not be one of them:
 * a token everybody can read would be spent by everybody. The country searched is that of the Market's
 * own addresses, so there is nothing to choose here.
 */
export const MAPBOX_SEARCH_CONNECTION: ConnectionService = {
  code: 'mapbox-search',
  scope: 'site',
  fields: [{ code: 'token', kind: 'secret', pattern: MAPBOX_SEARCH_TOKEN }],
  apartFrom: 'mapbox-maps',
  highRisk: () => false,
  serverValues: ({ mapboxSearchToken }) =>
    mapboxSearchToken === null ? null : { token: mapboxSearchToken },
  probe,
};
