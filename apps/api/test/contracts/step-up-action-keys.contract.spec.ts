import { readFileSync } from 'node:fs';
import { devNull } from 'node:os';
import path from 'node:path';
import { Test, type TestingModule } from '@nestjs/testing';
import pino from 'pino';
import { AppModule } from '../../src/app.module';
import { STEP_UP_ACTION_KEYS } from '../../src/modules/identity/domain/step-up';
import {
  StepUpActionRegistry,
  type StepUpActionDeclaration,
} from '../../src/platform/authz/step-up-registry';
import { testAppConfig } from '../support/test-config';

// BUG-049: identity keeps a closed list of step-up action keys (STEP_UP_ACTION_KEYS). It is the
// enum of the step-up audit rows and the allow-list of `POST /identity/admin/step-up/verify` and
// of the seller policy screen. Fourteen admin actions (and ten more of settings and assistant)
// were registered by their modules but never added to it, so the verify route answered
// `step-up.action-unknown` and no code could ever open them. This contract reads the registry of
// the booted application, in both roles, so a module added later is covered without editing this
// file, and requires both lists to hold exactly the same keys.

// BUG-051: the panel's two-step dialog names the action from `step-up.action.<key>` of the panel's
// messages and says only "to do this" when the key has none. Fifteen admin actions (the pickup
// code reissue among them) had no message. Every registered action must have one in the panel of
// its audience, so a new action cannot ship with the vague text.

/** Whether `step-up.action.<key>` of a panel's English messages is a non-empty string. */
function panelNames(panel: 'admin' | 'seller', key: string): boolean {
  const file = path.join(__dirname, '..', '..', '..', panel, 'messages', 'en.json');
  let node: unknown = (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>)[
    'step-up'
  ];
  for (const part of ['action', ...key.split('.')]) {
    if (typeof node !== 'object' || node === null) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' && node.trim().length > 0;
}

async function registryOf(role: 'api' | 'worker'): Promise<{
  moduleRef: TestingModule;
  keys: string[];
  actions: readonly StepUpActionDeclaration[];
}> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.register({
        config: testAppConfig({ APP_ROLE: role }),
        logDestination: pino.destination(devNull),
      }),
    ],
  }).compile();
  const actions = moduleRef.get(StepUpActionRegistry).list();
  const keys = actions.map((action) => action.key);
  return { moduleRef, keys, actions };
}

describe('step-up action keys contract (BUG-049)', () => {
  const graphs = new Map<
    'api' | 'worker',
    { moduleRef: TestingModule; keys: string[]; actions: readonly StepUpActionDeclaration[] }
  >();

  beforeAll(async () => {
    for (const role of ['api', 'worker'] as const) graphs.set(role, await registryOf(role));
  });

  afterAll(async () => {
    for (const { moduleRef } of graphs.values()) await moduleRef.close();
  });

  it('the booted registry holds actions (the check below is not vacuous)', () => {
    expect(graphs.get('api')!.keys.length).toBeGreaterThan(0);
  });

  it.each(['api', 'worker'] as const)(
    'every action registered in the %s role is on the identity key list',
    (role) => {
      const allowed = new Set<string>(STEP_UP_ACTION_KEYS);
      expect(graphs.get(role)!.keys.filter((key) => !allowed.has(key))).toEqual([]);
    },
  );

  it('the identity key list holds no key that no module registers', () => {
    const registered = new Set(graphs.get('api')!.keys);
    expect(STEP_UP_ACTION_KEYS.filter((key) => !registered.has(key))).toEqual([]);
  });

  it('both roles register the same actions', () => {
    expect(graphs.get('worker')!.keys).toEqual(graphs.get('api')!.keys);
  });

  it.each(['admin', 'seller'] as const)(
    'every %s action has a name for the two-step dialog of its panel (BUG-051)',
    (panel) => {
      const unnamed = graphs
        .get('api')!
        .actions.filter((action) => (action.audience ?? 'seller') === panel)
        .map((action) => action.key)
        .filter((key) => !panelNames(panel, key));
      expect(unnamed).toEqual([]);
    },
  );

  // A buyer action has no two-step dialog: the store asks for an emailed code in its own words.
  it('the only customer action is spending store credit (marketing 3.1e)', () => {
    const customer = graphs.get('api')!.actions.filter((action) => action.audience === 'customer');
    expect(customer.map((action) => action.key)).toEqual(['wallet.credit.spend']);
  });
});
