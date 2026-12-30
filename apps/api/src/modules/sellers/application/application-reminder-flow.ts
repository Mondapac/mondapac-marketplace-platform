import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import { derivedId } from '../../../platform/hashing/derived-id';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  reminderStandingOf,
  type ReminderStanding,
  type RemindersSent,
} from '../domain/application-reminder';
import { ApplicationReminderDue } from '../domain/events';
import { draftRequirementsOf } from './draft/draft-support';
import type { ApplicationReminderStore } from './ports/application-reminders';
import type { SellerFileRepository } from './ports/seller-file.repository';
import type { OnboardingAreas } from './ports/seller-market-formats';
import type { SellerMarketPolicy } from './ports/seller-market-policy';

export interface ReminderReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly files: SellerFileRepository;
  readonly reminders: ApplicationReminderStore;
  readonly policy: SellerMarketPolicy;
  readonly onboardingAreas: Pick<OnboardingAreas, 'openCodes'>;
}

/** What `sellers` holds of an application that a reminder may be about. */
export type ReminderFacts =
  | { readonly kind: 'none' }
  /** Submitted at least once, or decided: a reminder says nothing true any more. */
  | { readonly kind: 'submitted' }
  /** Its address is outside every area that takes sellers, so finishing it leads nowhere. */
  | { readonly kind: 'outside-area'; readonly sent: RemindersSent | null }
  | {
      readonly kind: 'unfinished';
      readonly standing: ReminderStanding;
      readonly sent: RemindersSent | null;
    };

/** Reads one application in a read-only unit of its own. A fault throws. */
export async function reminderFactsOf(
  deps: ReminderReadDependencies,
  { market }: CallContext,
  sellerId: Id<'Seller'>,
): Promise<ReminderFacts> {
  const requirements = draftRequirementsOf(deps.policy, market);
  if (requirements === null) throw new Error('application-reminder: the Market takes no sellers');
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const file = await deps.files.findById(market, sellerId);
      return ok({
        file,
        submitted: file !== null && (await deps.reminders.everSubmitted(market, sellerId)),
        sent: file === null ? null : await deps.reminders.sentOf(market, sellerId),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) throw new Error('application-reminder: the read unit failed');
  const { file, submitted, sent } = read.value;
  if (file === null) return { kind: 'none' };
  if (submitted || file.state.hasApprovedRevision) return { kind: 'submitted' };
  const { address, serviceAreaCode } = file.state.draft;
  if (address !== null) {
    const open = await deps.onboardingAreas.openCodes(market);
    if (serviceAreaCode === null || !open.includes(serviceAreaCode)) {
      return { kind: 'outside-area', sent };
    }
  }
  return { kind: 'unfinished', standing: reminderStandingOf(file.missing(requirements)), sent };
}

/** The aggregate of a seller's reminders: its version is the number of the reminder. */
const REMINDERS_NAMESPACE = 'sellers.application-reminders.aggregate.v1';

/**
 * Counts the next reminder and records the event that mails it, in the open unit. False: another run, an
 * admin or the seller's stop was first, and nothing goes out.
 */
export async function countReminder(
  deps: { readonly reminders: ApplicationReminderStore; readonly outbox: OutboxWriter },
  context: CallContext,
  sellerId: Id<'Seller'>,
  sent: RemindersSent | null,
  now: Temporal.Instant,
  /** Counted by the job, and not by an admin. */
  automatic: boolean,
): Promise<boolean> {
  if (!(await deps.reminders.count(context.market, sellerId, sent, now))) return false;
  await deps.outbox.append(context, [
    ApplicationReminderDue.record({
      aggregateId: derivedId(REMINDERS_NAMESPACE, sellerId),
      aggregateVersion: (sent?.sentCount ?? 0) + 1,
      occurredAt: now,
      payload: { sellerId, automatic },
    }),
  ]);
  return true;
}
