import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CERTIFICATION_TYPE_EDIT } from '../../contracts/permissions';
import { MAX_WARNING_THRESHOLD_DAYS } from '../../domain/warning-days';
import { MAX_CHANGE_REASON_LENGTH } from '../../domain/registry';
import {
  MAX_ELIGIBLE_ACTIVITIES,
  MAX_MIN_DAYS_LEFT,
  MAX_REMINDER_DAYS,
  MAX_REVIEW_CHECK_LENGTH,
  MAX_REVIEW_CHECKS,
  MAX_VALIDITY_MONTHS,
} from '../../domain/type-limits';
import {
  MAX_CHOICE_LABEL_LENGTH,
  MAX_REQUIREMENT_CHOICES,
  MAX_REQUIREMENT_HELP_LENGTH,
  MAX_REQUIREMENT_TITLE_LENGTH,
  MAX_REQUIREMENTS,
  MIN_REQUIREMENT_CHOICES,
  REQUIREMENT_KINDS,
} from '../../domain/type-requirement';
import {
  MAX_SELLER_GUIDE_LENGTH,
  MAX_TERM_LENGTH,
  MAX_TERMS_PER_LOCALE,
  MAX_TYPE_DESCRIPTION_LENGTH,
  MAX_TYPE_NAME_LENGTH,
  VERIFICATION_MODES,
} from '../../domain/type-revision';
import { adminOf, type RegistryDependencies } from '../registry/registry.shared';

export interface TypeNewOptionsOutput {
  /** The Market's supported locales: the form has one wording section per locale. */
  readonly locales: string[];
  readonly verificationModes: string[];
  readonly defaultBases: string[];
  /** The badge artwork the storefront has; `text` shows the type's name. */
  readonly badgeArtworkKeys: string[];
  /** The kinds of answer a requirement can ask for. */
  readonly requirementKinds: string[];
  readonly limits: {
    readonly codeMinLength: number;
    readonly codeMaxLength: number;
    readonly nameMaxLength: number;
    readonly descriptionMaxLength: number;
    readonly claimTermsPerLocale: number;
    readonly claimTermMaxLength: number;
    readonly reasonMaxLength: number;
    readonly sellerGuideMaxLength: number;
    readonly requirements: number;
    readonly requirementTitleMaxLength: number;
    readonly requirementHelpMaxLength: number;
    readonly requirementChoicesMin: number;
    readonly requirementChoicesMax: number;
    readonly requirementChoiceLabelMaxLength: number;
    readonly eligibleActivities: number;
    readonly validityMonthsMax: number;
    readonly minDaysLeftMax: number;
    readonly reminderDays: number;
    readonly reminderDaysMax: number;
    readonly reviewChecks: number;
    readonly reviewCheckMaxLength: number;
  };
}

export type TypeNewOptionsFailure = { readonly code: 'access.denied' };

/**
 * `types.new-options` (new-type design 5; FE-091): what the New type form offers, so the panel
 * hard-codes neither the Market's locales nor the artwork list nor the limits. Reads no row.
 * Rule: key `certification.type.edit` (the form is for proposing), the admin population.
 */
export class TypeNewOptions extends UseCase<
  Record<string, never>,
  TypeNewOptionsOutput,
  TypeNewOptionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.type-new-options',
    rule: { kind: 'permissions', allOf: [CERTIFICATION_TYPE_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RegistryDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<TypeNewOptionsOutput, TypeNewOptionsFailure>> {
    if (adminOf(context, { write: false }) === null) {
      return Promise.resolve(err({ code: 'access.denied' }));
    }
    return Promise.resolve(
      ok({
        locales: [...(this.deps.writableLocales ?? this.deps.supportedLocales)(context.market)],
        verificationModes: [...VERIFICATION_MODES],
        defaultBases: ['SELLER_REQUIRED', 'NOT_APPLICABLE'],
        badgeArtworkKeys: [...this.deps.badgeArtworkKeys],
        requirementKinds: [...REQUIREMENT_KINDS],
        limits: {
          codeMinLength: 2,
          codeMaxLength: 32,
          nameMaxLength: MAX_TYPE_NAME_LENGTH,
          descriptionMaxLength: MAX_TYPE_DESCRIPTION_LENGTH,
          claimTermsPerLocale: MAX_TERMS_PER_LOCALE,
          claimTermMaxLength: MAX_TERM_LENGTH,
          reasonMaxLength: MAX_CHANGE_REASON_LENGTH,
          sellerGuideMaxLength: MAX_SELLER_GUIDE_LENGTH,
          requirements: MAX_REQUIREMENTS,
          requirementTitleMaxLength: MAX_REQUIREMENT_TITLE_LENGTH,
          requirementHelpMaxLength: MAX_REQUIREMENT_HELP_LENGTH,
          requirementChoicesMin: MIN_REQUIREMENT_CHOICES,
          requirementChoicesMax: MAX_REQUIREMENT_CHOICES,
          requirementChoiceLabelMaxLength: MAX_CHOICE_LABEL_LENGTH,
          eligibleActivities: MAX_ELIGIBLE_ACTIVITIES,
          validityMonthsMax: MAX_VALIDITY_MONTHS,
          minDaysLeftMax: MAX_MIN_DAYS_LEFT,
          reminderDays: MAX_REMINDER_DAYS,
          reminderDaysMax: MAX_WARNING_THRESHOLD_DAYS,
          reviewChecks: MAX_REVIEW_CHECKS,
          reviewCheckMaxLength: MAX_REVIEW_CHECK_LENGTH,
        },
      }),
    );
  }
}
