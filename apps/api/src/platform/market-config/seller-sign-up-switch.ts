import { Module, type DynamicModule, type Type } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';

/**
 * Whether people can create a seller account themselves in a Market now (seller sign-up journey PR
 * 0.4). `identity` asks it before it makes an account; `settings` answers it from the admin's
 * switch. A port here because `identity` imports no module (identity brief R7) and `settings`
 * imports `identity`.
 */
export interface SellerSignUpSwitch {
  /**
   * The admin's stored switch, else the Market's configured start; false when neither is there or
   * the store cannot be read (fail closed). It opens a unit of its own: ask before opening one.
   */
  isOpen(context: CallContext): Promise<boolean>;
}

export const SELLER_SIGN_UP_SWITCH = Symbol('SELLER_SIGN_UP_SWITCH');
/** The implementation, as the module passed to {@link SellerSignUpSwitchModule} exports it. */
export const SELLER_SIGN_UP_SWITCH_SOURCE = Symbol('SELLER_SIGN_UP_SWITCH_SOURCE');

/**
 * Global: exports the port's token only. `app.module.ts` passes the module that provides and
 * exports the source (`settings`), so `platform/` imports no module.
 */
@Module({})
export class SellerSignUpSwitchModule {
  static register(source: Type): DynamicModule {
    return {
      module: SellerSignUpSwitchModule,
      global: true,
      imports: [source],
      providers: [{ provide: SELLER_SIGN_UP_SWITCH, useExisting: SELLER_SIGN_UP_SWITCH_SOURCE }],
      exports: [SELLER_SIGN_UP_SWITCH],
    };
  }
}
