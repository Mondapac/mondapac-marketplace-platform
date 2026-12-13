import { describe, expect, it } from 'vitest';
import { assertClientAddressForwarding, parsePanelConfig, parsePanelHosts } from './config.ts';

const SECRET = Buffer.alloc(32, 7).toString('base64');

describe('parsePanelHosts', () => {
  it('parses origin=MARKET pairs', () => {
    expect(parsePanelHosts('http://agent.localhost:3004=AU, https://agent.example.nz=NZ')).toEqual([
      { origin: 'http://agent.localhost:3004', host: 'agent.localhost:3004', marketId: 'AU' },
      { origin: 'https://agent.example.nz', host: 'agent.example.nz', marketId: 'NZ' },
    ]);
  });

  it.each([
    ['', 'required'],
    ['agent.localhost=AU', 'not an origin'],
    ['http://a.test/path=AU', 'no path'],
    ['http://a.test=au', 'Market code'],
    ['http://a.test', 'origin=MARKET'],
    ['http://a.test=AU,http://a.test=NZ', 'twice'],
  ])('rejects %j', (raw, message) => {
    expect(() => parsePanelHosts(raw)).toThrow(message);
  });
});

describe('parsePanelConfig', () => {
  const env = {
    API_BASE_URL: 'http://localhost:3000',
    PANEL_HOSTS: 'http://agent.localhost:3004=AU',
    PANEL_MARKET_NAME: 'Australia',
    PANEL_LOCALE: 'en-AU',
    PANEL_SUPPORT_EMAIL: 'support@example.com',
  };

  it('reads every setting, with no signing key locally', () => {
    const config = parsePanelConfig(env);
    expect(config.apiBaseUrl).toBe('http://localhost:3000');
    expect(config.marketName).toBe('Australia');
    expect(config.locale).toBe('en-AU');
    expect(config.supportEmail).toBe('support@example.com');
    expect(config.clientAddressKey).toBeNull();
  });

  it.each([
    'API_BASE_URL',
    'PANEL_HOSTS',
    'PANEL_MARKET_NAME',
    'PANEL_LOCALE',
    'PANEL_SUPPORT_EMAIL',
  ])('fails without %s (no default)', (name) => {
    expect(() => parsePanelConfig({ ...env, [name]: '' })).toThrow(name);
  });

  it.each(['agent', 'agent-2026-12', 'panel-agent', 'panel-agent-2'])(
    "takes the portal's own keyId %j",
    (keyId) => {
      const config = parsePanelConfig({
        ...env,
        BFF_CLIENT_ADDRESS_KEY_ID: keyId,
        BFF_CLIENT_ADDRESS_SECRET: SECRET,
      });
      expect(config.clientAddressKey?.keyId).toBe(keyId);
    },
  );

  it.each(['admin', 'panel-admin', 'panel-seller', 'storefront', 'agents', 'agentx', 'my-agent'])(
    'refuses the keyId %j of another panel (ADR-0045 decision 7)',
    (keyId) => {
      expect(() =>
        parsePanelConfig({
          ...env,
          BFF_CLIENT_ADDRESS_KEY_ID: keyId,
          BFF_CLIENT_ADDRESS_SECRET: SECRET,
        }),
      ).toThrow('own key');
    },
  );
});

describe('assertClientAddressForwarding', () => {
  const base = {
    apiBaseUrl: 'http://api.test',
    marketName: 'Australia',
    locale: 'en-AU',
    supportEmail: 'support@example.com',
  };

  it('allows no key on *.localhost only', () => {
    expect(() =>
      assertClientAddressForwarding({
        ...base,
        hosts: parsePanelHosts('http://agent.localhost:3004=AU'),
        clientAddressKey: null,
      }),
    ).not.toThrow();
    expect(() =>
      assertClientAddressForwarding({
        ...base,
        hosts: parsePanelHosts('https://agent.au.mondapac.test=AU'),
        clientAddressKey: null,
      }),
    ).toThrow('ADR-0037');
  });
});
