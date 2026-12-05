import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { SettingsDependencies } from '../settings-dependencies';
import {
  readReviewsStoredSettings,
  type ReviewsStoredSettings,
  type Unavailable,
} from './read-reviews-settings.use-case';

/** `settings.read-reviews-settings-system`: the twin for the Market's system actor (jobs, events). */
export class ReadReviewsSettingsSystem extends UseCase<
  Record<string, never>,
  ReviewsStoredSettings,
  Unavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-reviews-settings-system',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SettingsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return readReviewsStoredSettings(this.deps, context);
  }
}
