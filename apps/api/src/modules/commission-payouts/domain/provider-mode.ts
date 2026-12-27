/**
 * The mode of Stripe a deployment runs in, from its secret key. Stripe keeps the two modes on
 * separate Dashboard pages, so a link to a case must name the right one. The panel never guesses it.
 */
export const PROVIDER_MODES = ['test', 'live'] as const;
export type ProviderMode = (typeof PROVIDER_MODES)[number];
