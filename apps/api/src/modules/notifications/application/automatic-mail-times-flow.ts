import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { changeReasonOf } from '../../../platform/text/change-reason';
import { NOTIFICATIONS_AUTOMATIC_MAIL_TIMES_STEP_UP } from '../contracts/step-up';
import { AutomaticMailTimesChanged } from '../domain/audit';
import {
  automaticMailHoursOf,
  automaticMailTimesProofSubject,
  DEFAULT_AUTOMATIC_MAIL_TIMES,
  isAutomaticMail,
  notBeforeOf,
} from '../domain/automatic-mail';
import {
  timesViewOf,
  type AutomaticMailAdminDependencies,
  type AutomaticMailAdminFailure,
  type AutomaticMailTimesView,
} from './automatic-mail-switch-flow';
import type { StoredAutomaticMailTimes } from './ports/automatic-mail.repository';

export interface AutomaticMailTimesInput {
  readonly message: unknown;
  readonly startHours: unknown;
  /** Null for a message that has none. */
  readonly stopHours: unknown;
  readonly reason: unknown;
  readonly expectedVersion: unknown;
}

/**
 * Sets when a message goes out, over the version the screen read, on or off alike. It spends the
 * admin's proof for exactly these hours of this message at this version, in the same unit. In force
 * from the next run, for customers whose moment is still to come (`notBeforeOf`). The hours it has
 * change nothing.
 */
export async function changeAutomaticMailTimes(
  deps: AutomaticMailAdminDependencies,
  context: CallContext,
  input: AutomaticMailTimesInput,
): Promise<Result<AutomaticMailTimesView, AutomaticMailAdminFailure>> {
  const { actor, market } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
    return err({ code: 'access.denied' });
  }
  const { message, expectedVersion } = input;
  if (!isAutomaticMail(message)) return err({ code: 'notifications.automatic-mail-not-found' });
  const hours = automaticMailHoursOf(message, input);
  const reason = changeReasonOf(input.reason);
  const version =
    typeof expectedVersion === 'number' &&
    Number.isSafeInteger(expectedVersion) &&
    expectedVersion >= 0
      ? expectedVersion
      : null;
  if (!('startHours' in hours) || reason === null || version === null) {
    return err({
      code: 'validation.failed',
      fields: [
        ...('startHours' in hours ? [] : hours.map((path) => ({ path, code: 'range' }))),
        ...(reason === null ? [{ path: 'reason', code: 'invalid' }] : []),
        ...(version === null ? [{ path: 'expectedVersion', code: 'range' }] : []),
      ],
    });
  }
  const saved = await deps.unitOfWork.run<
    StoredAutomaticMailTimes | undefined,
    AutomaticMailAdminFailure
  >(market, async () => {
    const stored = (await deps.mails.times(market)).get(message);
    const before = stored ?? DEFAULT_AUTOMATIC_MAIL_TIMES[message];
    if (before.version !== version) return err({ code: 'notifications.conflict' });
    if (before.startHours === hours.startHours && before.stopHours === hours.stopHours) {
      return ok(stored);
    }
    const spent = await deps.stepUp.consume(
      context,
      NOTIFICATIONS_AUTOMATIC_MAIL_TIMES_STEP_UP,
      automaticMailTimesProofSubject(message, hours, version),
    );
    if (!spent.ok) return spent;
    const changedAt = deps.clock.now();
    const next: StoredAutomaticMailTimes = {
      ...hours,
      version: version + 1,
      notBefore: notBeforeOf(message, before, hours, changedAt),
      reason,
    };
    const by = { changedAt, changedBy: actor.accountId };
    if (!(await deps.mails.appendTimes(market, message, next, by))) {
      return err({ code: 'notifications.conflict' });
    }
    await deps.audit.record(
      context,
      AutomaticMailTimesChanged.entry(message, {
        before: {
          startHours: before.startHours,
          stopHours: before.stopHours,
          version: before.version,
        },
        after: {
          ...hours,
          version: next.version,
          notBefore: next.notBefore,
          stepUpSessionId: spent.value.sessionId,
          stepUpVerifiedAt: spent.value.verifiedAt,
        },
      }),
    );
    return ok(next);
  });
  return saved.ok ? ok(await timesViewOf(deps, context, message, saved.value)) : saved;
}
