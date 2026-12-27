import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ChangeScope, LastChanged } from '../../../platform/audit/change-trail';
import {
  isPlatformAdminActor,
  type ConsumedStepUp,
  type StepUpProofConsumer,
  type StepUpRefusal,
} from '../../../platform/authz';
import { NOTIFICATIONS_AUTOMATIC_MAIL_STEP_UP } from '../contracts/step-up';
import { AutomaticMailSwitched, AutomaticMailTimesChanged } from '../domain/audit';
import {
  AUTOMATIC_MAILS,
  automaticMailProofSubject,
  AUTOMATIC_MAIL_KEPT_DAYS,
  DEFAULT_AUTOMATIC_MAIL_TIMES,
  isAutomaticMail,
  type AutomaticMail,
  type AutomaticMailHours,
  type AutomaticMailState,
} from '../domain/automatic-mail';
import { marketingContactEmail, type MarketingDependencies } from './marketing-mail-flow';
import type { NotificationsDependencies } from './notifications-dependencies';
import type {
  AutomaticMailRepository,
  AutomaticMailSwitch,
  StoredAutomaticMailTimes,
} from './ports/automatic-mail.repository';

export interface AutomaticMailAdminDependencies extends NotificationsDependencies {
  readonly mails: AutomaticMailRepository;
  readonly stepUp: StepUpProofConsumer;
  readonly sender: MarketingDependencies['sender'];
}

export type AutomaticMailAdminFailure =
  | StepUpRefusal
  | { readonly code: 'notifications.automatic-mail-not-found' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'notifications.conflict'; readonly lastChanged?: LastChanged | null };

/** When an automatic email goes out, as the admin page shows it; version 0 while never changed. */
export interface AutomaticMailTimesView extends AutomaticMailHours {
  readonly version: number;
  /** Why it was changed last, in the admin's words. */
  readonly reason: string | null;
  readonly lastChanged: LastChanged | null;
}

/** One automatic email on the admin page: its switch and what became of its mails. */
export interface AutomaticMailView extends AutomaticMailSwitch {
  readonly message: AutomaticMail;
  readonly lastChanged: LastChanged | null;
  readonly times: AutomaticMailTimesView;
  /** How many mails are in each state; a state that is not here has none. */
  readonly counts: Readonly<Partial<Record<AutomaticMailState, number>>>;
}

export interface AutomaticMailsView {
  /** The Market's own setting: while it is `off`, nothing is sent whatever the switches say. */
  readonly mode: 'off' | 'test' | 'live';
  /** False while the Market's sender details are incomplete: all marketing mail is held then. */
  readonly senderReady: boolean;
  readonly holdOutBps: number;
  readonly days: number;
  readonly messages: readonly AutomaticMailView[];
}

const NEVER_CHANGED: AutomaticMailSwitch = { isOn: false, version: 0 };

const changesOf = (
  message: AutomaticMail,
  { action }: { readonly action: string } = AutomaticMailSwitched,
): ChangeScope => ({
  actions: [action],
  targetId: message,
});

/** Who changed the switch last; one that was never changed has no row to look for. */
export const lastSwitched = (
  deps: Pick<AutomaticMailAdminDependencies, 'trail'>,
  context: CallContext,
  message: AutomaticMail,
): Promise<LastChanged | null> => deps.trail.lastChanged(context, changesOf(message));

/** Who changed the times last; times that were never changed have no row to look for. */
export const lastTimesChanged = (
  deps: Pick<AutomaticMailAdminDependencies, 'trail'>,
  context: CallContext,
  message: AutomaticMail,
): Promise<LastChanged | null> =>
  deps.trail.lastChanged(context, changesOf(message, AutomaticMailTimesChanged));

/** The three automatic emails of the Market. Numbers only: never who was sent one. */
export async function viewAutomaticMails(
  deps: AutomaticMailAdminDependencies,
  context: CallContext,
): Promise<Result<AutomaticMailsView, AutomaticMailAdminFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const { market } = context;
  const since = deps.clock.now().subtract({ hours: AUTOMATIC_MAIL_KEPT_DAYS * 24 });
  const read = await deps.unitOfWork.run(
    market,
    async () =>
      ok({
        switches: await deps.mails.switches(market),
        times: await deps.mails.times(market),
        counts: await deps.mails.countsSince(market, since),
      }),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { switches, times, counts } = read.value;
  const messages: AutomaticMailView[] = [];
  for (const message of AUTOMATIC_MAILS) {
    const kept = switches.get(message) ?? NEVER_CHANGED;
    messages.push({
      message,
      ...kept,
      lastChanged: kept.version === 0 ? null : await lastSwitched(deps, context, message),
      times: await timesViewOf(deps, context, message, times.get(message)),
      counts: counts.get(message) ?? {},
    });
  }
  const settings = deps.policy.automaticMails(market);
  return ok({
    mode: settings?.mode ?? 'off',
    senderReady:
      (await marketingContactEmail(deps, context)) !== null &&
      (await deps.sender.isIdentified(market)),
    holdOutBps: settings?.holdOutBps ?? 0,
    days: AUTOMATIC_MAIL_KEPT_DAYS,
    messages,
  });
}

/** The times of one message for the page. */
export async function timesViewOf(
  deps: Pick<AutomaticMailAdminDependencies, 'trail'>,
  context: CallContext,
  message: AutomaticMail,
  stored: StoredAutomaticMailTimes | undefined,
): Promise<AutomaticMailTimesView> {
  const { startHours, stopHours, version } = stored ?? DEFAULT_AUTOMATIC_MAIL_TIMES[message];
  return {
    startHours,
    stopHours,
    version,
    reason: stored?.reason ?? null,
    lastChanged: stored === undefined ? null : await lastTimesChanged(deps, context, message),
  };
}

export interface SwitchInput {
  readonly message: unknown;
  readonly isOn: unknown;
  readonly expectedVersion: unknown;
}

/**
 * Switches a message on or off from the version the screen read. On spends the admin's fresh proof
 * for this message at this version, in the same unit; off needs none. The state it has already
 * changes nothing.
 */
export async function switchAutomaticMail(
  deps: AutomaticMailAdminDependencies,
  context: CallContext,
  { message, isOn, expectedVersion }: SwitchInput,
): Promise<Result<AutomaticMailSwitch, AutomaticMailAdminFailure>> {
  const { actor, market } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
    return err({ code: 'access.denied' });
  }
  if (typeof message !== 'string' || !isAutomaticMail(message)) {
    return err({ code: 'notifications.automatic-mail-not-found' });
  }
  if (typeof isOn !== 'boolean') {
    return err({ code: 'validation.failed', fields: [{ path: 'isOn', code: 'type' }] });
  }
  if (
    typeof expectedVersion !== 'number' ||
    !Number.isSafeInteger(expectedVersion) ||
    expectedVersion < 0
  ) {
    return err({ code: 'validation.failed', fields: [{ path: 'expectedVersion', code: 'range' }] });
  }
  return deps.unitOfWork.run<AutomaticMailSwitch, AutomaticMailAdminFailure>(market, async () => {
    const before = (await deps.mails.switches(market)).get(message) ?? NEVER_CHANGED;
    if (before.version !== expectedVersion) return err({ code: 'notifications.conflict' });
    if (before.isOn === isOn) return ok(before);
    let proof: ConsumedStepUp | null = null;
    if (isOn) {
      const spent = await deps.stepUp.consume(
        context,
        NOTIFICATIONS_AUTOMATIC_MAIL_STEP_UP,
        automaticMailProofSubject(message, before.version),
      );
      if (!spent.ok) return spent;
      proof = spent.value;
    }
    const after: AutomaticMailSwitch = { isOn, version: before.version + 1 };
    const written = await deps.mails.writeSwitch(market, message, after, {
      changedAt: deps.clock.now(),
      changedBy: actor.accountId,
    });
    if (!written) return err({ code: 'notifications.conflict' });
    await deps.audit.record(
      context,
      AutomaticMailSwitched.entry(message, {
        before,
        after: {
          ...after,
          stepUpSessionId: proof?.sessionId ?? null,
          stepUpVerifiedAt: proof?.verifiedAt ?? null,
        },
      }),
    );
    return ok(after);
  });
}
