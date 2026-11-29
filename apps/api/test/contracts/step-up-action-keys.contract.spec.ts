import { devNull } from 'node:os';
import { Test, type TestingModule } from '@nestjs/testing';
import pino from 'pino';
import { AppModule } from '../../src/app.module';
import { STEP_UP_ACTION_KEYS } from '../../src/modules/identity/domain/step-up';
import { StepUpActionRegistry } from '../../src/platform/authz/step-up-registry';
import { testAppConfig } from '../support/test-config';

// BUG-049: identity keeps a closed list of step-up action keys (STEP_UP_ACTION_KEYS). It is the
// enum of the step-up audit rows and the allow-list of `POST /identity/admin/step-up/verify` and
// of the seller policy screen. Fourteen admin actions (and ten more of settings and assistant)
// were registered by their modules but never added to it, so the verify route answered
// `step-up.action-unknown` and no code could ever open them. This contract reads the registry of
// the booted application, in both roles, so a module added later is covered without editing this
// file, and requires both lists to hold exactly the same keys.

async function registryOf(role: 'api' | 'worker'): Promise<{
  moduleRef: TestingModule;
  keys: string[];
}> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.register({
        config: testAppConfig({ APP_ROLE: role }),
        logDestination: pino.destination(devNull),
      }),
    ],
  }).compile();
  const keys = moduleRef
    .get(StepUpActionRegistry)
    .list()
    .map((action) => action.key);
  return { moduleRef, keys };
}

describe('step-up action keys contract (BUG-049)', () => {
  const graphs = new Map<'api' | 'worker', { moduleRef: TestingModule; keys: string[] }>();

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
});
