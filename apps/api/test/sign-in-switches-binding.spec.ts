import type { SettingsFacade } from '../src/modules/settings';
import { SignInSwitchesBindingModule } from '../src/modules/settings/sign-in-switches-binding.module';
import { LateBoundSignInMethodSwitches } from '../src/modules/identity/infrastructure/social/late-bound-sign-in-method-switches';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { TEST_MARKETS } from './support/test-config';

// How the admin's switches of the buyer sign-in providers (settings) reach identity. The HTTP tests
// fake identity's port, so the real binding is checked here.

describe.each(TEST_MARKETS)('buyer sign-in switches binding in market %s', (market) => {
  const context = testCallContext(
    testMarketContext(market, PLATFORM_TENANT_ID),
    'anonymous',
    'sign-in-switches',
  );
  const bound = (methods: Record<string, boolean>) => {
    const switches = new LateBoundSignInMethodSwitches();
    const settings = { signInMethods: () => Promise.resolve(methods) } as unknown as SettingsFacade;
    new SignInSwitchesBindingModule(switches, settings).onModuleInit();
    return switches.switchedOn(context);
  };

  it('has every provider off until settings binds the switches', async () => {
    expect(await new LateBoundSignInMethodSwitches().switchedOn(context)).toEqual([]);
  });

  it('answers what settings says, for the providers identity knows only', async () => {
    expect(await bound({ google: false })).toEqual([]);
    expect(await bound({ google: true, myspace: true })).toEqual(['google']);
  });
});
