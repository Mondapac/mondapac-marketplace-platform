import type { ConnectionProbe } from '../connection-probe';
import type { ConnectionField, ConnectionService } from '../connection-service';
import { mapboxTokenOutcome } from './mapbox-token';

/** Both tokens are asked about, one after the other; whether a token allows our hosts is not known. */
const probe: ConnectionProbe = async (values, ask) => {
  const outcomes = [];
  for (const token of new Set([values['site-token']!, values['panel-token']!])) {
    const outcome = await mapboxTokenOutcome(token, ask);
    if (outcome === 'refused') return outcome;
    outcomes.push(outcome);
  }
  return outcomes.every((outcome) => outcome === 'working') ? 'working' : 'no-answer';
};

/** A public token (`pk.`) alone: every visitor's browser gets it, so a secret one (`sk.`) never fits. */
const token = (code: string): ConnectionField => ({
  code,
  kind: 'public',
  pattern: /^pk\.[A-Za-z0-9._-]{20,400}$/,
});

const style = (code: string, name: string): ConnectionField => ({
  code,
  kind: 'public',
  pattern: /^mapbox:\/\/styles\/[a-z0-9_-]{1,64}\/[A-Za-z0-9_-]{1,64}$/,
  fallback: `mapbox://styles/mapbox/${name}`,
});

/**
 * The browser tokens of the maps (ADR-0048, ADR-0074): the buyer site's and the admin panel's, and the
 * styles they draw. The site and the panel hold their tokens of before in their own environment, not
 * in the API's, so there is no server value here: `not-set` tells them to use it.
 */
export const MAPBOX_MAPS_CONNECTION: ConnectionService = {
  code: 'mapbox-maps',
  scope: 'site',
  fields: [
    token('site-token'),
    token('panel-token'),
    style('site-style', 'streets-v12'),
    style('panel-light-style', 'light-v11'),
    style('panel-dark-style', 'dark-v11'),
  ],
  apartFrom: 'mapbox-search',
  highRisk: () => false,
  serverValues: () => null,
  probe,
};
