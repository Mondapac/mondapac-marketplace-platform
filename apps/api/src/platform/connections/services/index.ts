import type { ConnectionService } from '../connection-service';
import { AMAZON_SES_CONNECTION } from './amazon-ses';
import { ABN_LOOKUP_CONNECTION } from './abn-lookup';
import {
  CLAUDE_ANTHROPIC_CONNECTION,
  CLAUDE_BEDROCK_CONNECTION,
  MONDAPAC_INTELLIGENCE_CONNECTION,
} from './ai-routes';
import { FACEBOOK_SIGN_IN_CONNECTION } from './facebook-sign-in';
import { GOOGLE_SIGN_IN_CONNECTION } from './google-sign-in';
import { MAPBOX_MAPS_CONNECTION } from './mapbox-maps';
import { MAPBOX_SEARCH_CONNECTION } from './mapbox-search';
import { AUSPOST_CONNECTION } from './auspost';
import { DOORDASH_DRIVE_CONNECTION } from './doordash-drive';
import { MONDAPAC_DRIVE_CONNECTION } from './mondapac-drive';
import { STRIPE_CONNECTION, STRIPE_WEBHOOKS_CONNECTION } from './stripe';
import { UBER_DIRECT_CONNECTION } from './uber-direct';
import { ZOOM2U_CONNECTION } from './zoom2u';

/** Every service an admin may keep keys for, in the order the page lists them. */
export const CONNECTION_SERVICES: readonly ConnectionService[] = [
  GOOGLE_SIGN_IN_CONNECTION,
  FACEBOOK_SIGN_IN_CONNECTION,
  ABN_LOOKUP_CONNECTION,
  MAPBOX_MAPS_CONNECTION,
  MAPBOX_SEARCH_CONNECTION,
  CLAUDE_BEDROCK_CONNECTION,
  CLAUDE_ANTHROPIC_CONNECTION,
  MONDAPAC_INTELLIGENCE_CONNECTION,
  STRIPE_CONNECTION,
  STRIPE_WEBHOOKS_CONNECTION,
  MONDAPAC_DRIVE_CONNECTION,
  UBER_DIRECT_CONNECTION,
  ZOOM2U_CONNECTION,
  DOORDASH_DRIVE_CONNECTION,
  AUSPOST_CONNECTION,
  AMAZON_SES_CONNECTION,
];
