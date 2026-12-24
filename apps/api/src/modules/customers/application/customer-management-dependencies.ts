import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { SecurityEvents } from '../../../platform/security-events/security-events';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { CustomerGroupUsageSource } from '../contracts/group-usage';
import type { AddressCipher } from './ports/address-cipher';
import type { AdminActionLimits } from './ports/admin-action-limits';
import type { AddressRepository } from './ports/address.repository';
import type { AdminDayZone } from './ports/admin-day-zone';
import type { CustomerGroupRepository } from './ports/customer-groups.repository';
import type { CustomerListReader } from './ports/customer-list.reader';
import type { IdentityManagementPeer } from './ports/customer-management-peers';
import type { CustomerNoteCipher, CustomerNoteRepository } from './ports/customer-notes.repository';
import type { CustomerStandingPeers } from './ports/customer-standing-peers';
import type { CustomerTimelineRepository } from './ports/customer-timeline.repository';
import type { SheetWriter } from './ports/sheet-writer';
import type { AccessProbe } from './saved-views/saved-view-shared';

/**
 * What the admin's management of customers (phase 2, PR 2a: groups, notes, the timeline and the
 * name edit) needs; one object built from the same ports for every such use case.
 */
export interface CustomerManagementDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly groups: CustomerGroupRepository;
  readonly notes: CustomerNoteRepository;
  readonly noteCipher: CustomerNoteCipher;
  readonly timeline: CustomerTimelineRepository;
  readonly listReader: CustomerListReader;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** Spends the admin step-up proof of a timeline export inside its unit. */
  readonly stepUp: StepUpProofConsumer;
  readonly sheetWriter: SheetWriter;
  /** The zone the day filters of the timeline and of "select all matching" are read in. */
  readonly dayZone: AdminDayZone;
  /** The address book, for the customer page's Addresses section (phase 2b). */
  readonly addresses: Pick<AddressRepository, 'list' | 'find'>;
  readonly addressCipher: Pick<AddressCipher, 'open'>;
  /** The per-admin limit of the address reveal (security review of #969, L3). */
  readonly adminLimits: AdminActionLimits;
  /** customers' own security event recorder: the bulk-reveal alert. */
  readonly securityEvents: SecurityEvents;
  /** Who still names a group (a live promotion's segment); advisory, read when archiving. */
  readonly groupUsage: CustomerGroupUsageSource;
  /**
   * Whether the caller also holds `reviews.customer-review.view`: without it the timeline (read,
   * export and so the Overview's last five) leaves out the review kinds (security review L1).
   */
  readonly reviewEventsCheck: AccessProbe;
  /**
   * Whether the caller also holds `legal.customer-consent.view`: without it the timeline leaves
   * out the consent kind (phase 2b, part 4).
   */
  readonly consentEventsCheck: AccessProbe;
  /** Bound at start by `CustomersReadModelsModule`; fails closed until then. */
  readonly identity: IdentityManagementPeer;
  /** The club and credit filters of "select all matching", from their owners; bound at start. */
  readonly standing: CustomerStandingPeers;
}
