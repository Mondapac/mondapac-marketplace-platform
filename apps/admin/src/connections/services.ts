// The outside services the Connections page knows, in page order. A new service is one entry here and
// its words under `connections.service.<code>` in the messages; its fields come from the API.

export interface ConnectionServiceInfo {
  readonly code: string;
  /**
   * The page with the switch that turns the service on or off (its name is the service's
   * `switch-page` text); absent for a service that is always on. A key never moves the switch.
   */
  readonly switchHref?: string;
  /** Where a key is made and cancelled, at the provider; absent for a service of our own. */
  readonly providerUrl?: string;
}

export const CONNECTION_SERVICES = [
  {
    code: 'abn-lookup',
    switchHref: '/settings/seller-sign-up#setting-seller-register-lookup',
    providerUrl: 'https://abr.business.gov.au/Tools/WebServices',
  },
  {
    code: 'claude-bedrock',
    switchHref: '/settings/ai-gateway',
    providerUrl: 'https://ap-southeast-2.console.aws.amazon.com/bedrock/home?region=ap-southeast-2',
  },
  {
    code: 'claude-anthropic',
    switchHref: '/settings/ai-gateway',
    providerUrl: 'https://platform.claude.com/settings/keys',
  },
  { code: 'mondapac-intelligence', switchHref: '/settings/ai-gateway' },
] as const satisfies readonly ConnectionServiceInfo[];

/** For texts that say where to cancel a key: `yes` for a service of our own, which has no site. */
export const ownService = (code: string): 'yes' | 'no' =>
  connectionService(code)?.providerUrl === undefined ? 'yes' : 'no';

export const connectionService = (code: string): ConnectionServiceInfo | undefined =>
  CONNECTION_SERVICES.find((service) => service.code === code);
