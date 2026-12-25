import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import { IdentityModule } from '../identity';
import {
  IDENTITY_SIGN_IN_SWITCHES,
  type SignInSwitchesBinding,
} from '../identity/contracts/sign-in-switches.binding';
import { SETTINGS_FACADE, type SettingsFacade } from './contracts';
import { SettingsModule } from './settings.module';

/**
 * Binds the buyer sign-in provider switches (Settings › Buyer accounts › Buyer sign-in) to
 * identity's social sign-in. A module of its own because settings imports identity; until it
 * binds at start, every provider is off. Registered beside the other binding modules in
 * `modules/index.ts`; not exported from the settings entry point.
 */
@Module({ imports: [IdentityModule, SettingsModule] })
export class SignInSwitchesBindingModule implements OnModuleInit {
  constructor(
    @Inject(IDENTITY_SIGN_IN_SWITCHES) private readonly identity: SignInSwitchesBinding,
    @Inject(SETTINGS_FACADE) private readonly settings: SettingsFacade,
  ) {}

  onModuleInit(): void {
    this.identity.bind({
      switchedOn: async (context: CallContext) =>
        Object.entries(await this.settings.signInMethods(context))
          .filter(([, on]) => on)
          .map(([method]) => method),
    });
  }
}
