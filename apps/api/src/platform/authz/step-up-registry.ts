import { Injectable, type Provider } from '@nestjs/common';

const MODULE_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const ACTION_KEY = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*){1,3}$/;

/** A sensitive action that can ask for a fresh two-step code (seller OTP policy; issue #491). */
export interface StepUpActionDeclaration {
  /** `<module>.<noun>.<verb>`; the first segment is the registering module. */
  readonly key: string;
  /** Whether the action asks for a code when the seller has set no rule of its own. */
  readonly defaultRequired: boolean;
  /** The platform floor: always required, the seller cannot turn it off. */
  readonly locked: boolean;
  /**
   * Whose panel the action is on (issue #491). Omitted: a seller action, which follows the shop's
   * rule and is listed on the shop's policy screen. `admin`: a platform admin action, which always
   * asks for a fresh code (it must be declared locked and required) and is never shown to a shop.
   * `customer`: a buyer action, proven by an emailed code on identity's own route (marketing
   * 3.1e); locked and required too, and never opened by `@RequiresStepUp`.
   */
  readonly audience?: 'seller' | 'admin' | 'customer';
  /**
   * The code opens one named subject, not the action as a whole (certificates PR 0.0): the panel
   * names the subject when it presents the code, the use case names it when it spends the proof
   * (`StepUpProofConsumer.consume`), and only the same subject opens. Admin actions only, and never
   * behind `@RequiresStepUp`, which knows no subject and refuses such an action.
   */
  readonly subjectBound?: true;
}

export class StepUpRegistryError extends Error {
  override readonly name = 'StepUpRegistryError';
}

/**
 * The code catalogue of step-up actions (seller OTP policy proposal, 2026-10-16). Each module
 * pushes its actions at bootstrap with {@link registerStepUpActions}, as it does permissions; the
 * policy screen lists only registered keys. Boot fails on a duplicate or malformed key, a key
 * whose first segment is not the registering module, and a locked action that is not required by
 * default. It holds the catalogue only: no seller rule, no database.
 */
@Injectable()
export class StepUpActionRegistry {
  readonly #actions = new Map<string, StepUpActionDeclaration>();
  #sealed = false;

  /** Nest calls this once every module has registered: later registration is a programmer error. */
  onApplicationBootstrap(): void {
    this.#sealed = true;
  }

  register(module: string, actions: readonly StepUpActionDeclaration[]): void {
    if (this.#sealed) throw new StepUpRegistryError('The step-up registry is sealed');
    if (!MODULE_NAME.test(module)) throw new StepUpRegistryError(`Malformed module "${module}"`);
    for (const action of actions) {
      if (!ACTION_KEY.test(action.key)) {
        throw new StepUpRegistryError(`Malformed step-up action key "${action.key}"`);
      }
      if (action.key.split('.')[0] !== module) {
        throw new StepUpRegistryError(`Step-up action "${action.key}" is not ${module}'s`);
      }
      if (
        action.audience !== undefined &&
        !['seller', 'admin', 'customer'].includes(action.audience)
      ) {
        throw new StepUpRegistryError(`Step-up action "${action.key}" has an unknown audience`);
      }
      if (action.audience === 'customer' && !action.locked) {
        throw new StepUpRegistryError(`Customer step-up action "${action.key}" must be locked`);
      }
      if (action.audience === 'admin' && !action.locked) {
        throw new StepUpRegistryError(`Admin step-up action "${action.key}" must be locked`);
      }
      if (action.subjectBound === true && action.audience !== 'admin') {
        throw new StepUpRegistryError(`Only an admin action may bind a subject: "${action.key}"`);
      }
      if (action.locked && !action.defaultRequired) {
        throw new StepUpRegistryError(`Locked step-up action "${action.key}" must be required`);
      }
      if (this.#actions.has(action.key)) {
        throw new StepUpRegistryError(`Step-up action "${action.key}" is declared twice`);
      }
      this.#actions.set(action.key, Object.freeze({ ...action }));
    }
  }

  get(key: string): StepUpActionDeclaration | undefined {
    return this.#actions.get(key);
  }

  /** Every action, sorted by key. */
  list(): readonly StepUpActionDeclaration[] {
    return [...this.#actions.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }
}

/**
 * The line of a module's Nest module that registers its step-up actions:
 * `providers: [registerStepUpActions('pricing', PRICING_STEP_UP_ACTIONS)]`.
 */
export function registerStepUpActions(
  module: string,
  actions: readonly StepUpActionDeclaration[],
): Provider {
  return {
    provide: Symbol(`step-up-actions:${module}`),
    inject: [StepUpActionRegistry],
    useFactory: (registry: StepUpActionRegistry) => {
      registry.register(module, actions);
      return module;
    },
  };
}
