import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { blockCountDay, type BlockFieldProblem } from '../domain/block-count';
import { readSignUpStep, SIGN_UP_COUNT_RETENTION } from '../domain/sign-up-count';
import type { LivePopupVersion } from './ports/live-popup';
import type { SignUpCountRepository } from './ports/sign-up-count.repository';

// Counts of the guest sign-up popup (guest sign-up PR 1.2). The storefront reports one step of a
// browser; engagement adds one to that step's count of the UTC day, the test group and the screen
// class. Nothing about the sender is read: not the session, a cookie, the address or the browser. A
// step is counted only while storefront says that very version is live now and is a sign-up form;
// one that is not counted is skipped without a sign.

export interface SignUpCountDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly signUpCounts: SignUpCountRepository;
  /** The sign-up form buyers may be shown now, from storefront's public contract. */
  readonly livePopup: Pick<LivePopupVersion, 'ofSignUpForm'>;
  readonly clock: Clock;
}

export type SignUpCountFailure = {
  readonly code: 'validation.failed';
  readonly fields: readonly BlockFieldProblem[];
};

export interface RecordSignUpStepInput {
  /** The request body, unchecked. */
  readonly body: Readonly<Record<string, unknown>>;
  /** `Sec-GPC: 1` on the request: nothing is counted. */
  readonly globalPrivacyControl: boolean;
}

/**
 * Counts one step. The body is checked first (so a malformed body is a 400 with or without Global
 * Privacy Control); with Global Privacy Control nothing is read or counted. `recorded` is for the
 * route's own log; never part of the answer.
 */
export async function recordSignUpStep(
  deps: SignUpCountDependencies,
  context: CallContext,
  input: RecordSignUpStepInput,
): Promise<Result<{ readonly recorded: boolean }, SignUpCountFailure>> {
  const read = readSignUpStep(input?.body ?? {});
  if (!read.ok) return err({ code: 'validation.failed', fields: read.fields });
  if (input.globalPrivacyControl) return ok({ recorded: false });

  const { event } = read;
  const live = await deps.livePopup.ofSignUpForm(context, event.popupId);
  if (live !== event.versionNo) return ok({ recorded: false });

  const now = deps.clock.now();
  return deps.unitOfWork.run<{ readonly recorded: boolean }, SignUpCountFailure>(
    context.market,
    async () => {
      await deps.signUpCounts.add(context.market, blockCountDay(now), now, event);
      return ok({ recorded: true });
    },
  );
}

/** Deletes, for one Market, the daily counts older than 13 months. Safe to run twice. */
export async function purgeExpiredSignUpCounts(
  deps: Pick<SignUpCountDependencies, 'unitOfWork' | 'signUpCounts' | 'clock'>,
  context: CallContext,
): Promise<Result<{ readonly signUpCounts: number }, never>> {
  const edge = blockCountDay(deps.clock.now()).subtract(SIGN_UP_COUNT_RETENTION);
  return deps.unitOfWork.run(context.market, async () =>
    ok({ signUpCounts: await deps.signUpCounts.purgeBefore(context.market, edge) }),
  );
}
