import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { parseLine } from '../../domain/draft-fields';
import type { SellersUnavailable } from '../draft/draft-support';
import type { AddressFormats, ServiceAreas } from '../ports/seller-market-formats';
import { failClosed } from '../published/read-published-stores';

/**
 * Whether the Market takes new sellers at a postcode: `open` in an area with seller onboarding on;
 * `not-yet` everywhere else; `unknown` when the text is not a postcode of the Market's format.
 */
export type OnboardingAreaAnswer = 'open' | 'not-yet' | 'unknown';

export type OnboardingAreaFailure =
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** The areas or the format could not be read: nobody can say, so the answer is not "not yet". */
  | SellersUnavailable;

export interface OnboardingAreaDependencies {
  readonly addressFormats: AddressFormats;
  readonly areas: ServiceAreas;
}

/** The most characters a postcode of any Market takes. */
const POSTCODE_MAX_LENGTH = 16;

/** Reads a typed postcode and says whether the Market takes sellers there; `postcode` as it is stored. */
export async function placeOfPostcode(
  deps: OnboardingAreaDependencies,
  context: CallContext,
  typed: unknown,
): Promise<
  Result<
    { readonly answer: OnboardingAreaAnswer; readonly postcode: string },
    OnboardingAreaFailure
  >
> {
  const line = parseLine(typed, POSTCODE_MAX_LENGTH);
  if (!line.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'postcode', code: line.error }] });
  }
  const postcode = line.value;
  const format = deps.addressFormats.formatOf(context.market);
  if (format === null) return err({ code: 'sellers.unavailable' });
  if (!new RegExp(format.postcodePattern, 'u').test(postcode)) {
    return ok({ answer: 'unknown', postcode });
  }
  return failClosed(context, 'onboarding-area', async () => {
    const area = await deps.areas.areaFor(context.market, postcode);
    return { answer: area?.sellerOnboardingEnabled === true ? 'open' : 'not-yet', postcode };
  });
}

/**
 * `sellers.onboarding-area` (seller sign-up journey PR 1.3): the postcode check of the public sell
 * page, before an account exists. Rule `anonymous`: the answer is public Market configuration.
 * It reads the format and the area the way `my-file.save-address` does, so the two agree, but it
 * is not a lock: the address step and the submission still decide. The postcode is neither
 * stored nor logged, and the answer names no area.
 */
export class OnboardingArea extends UseCase<
  { readonly postcode: unknown },
  OnboardingAreaAnswer,
  OnboardingAreaFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.onboarding-area',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OnboardingAreaDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly postcode: unknown },
  ): Promise<Result<OnboardingAreaAnswer, OnboardingAreaFailure>> {
    const place = await placeOfPostcode(this.deps, context, input?.postcode);
    return place.ok ? ok(place.value.answer) : place;
  }
}
