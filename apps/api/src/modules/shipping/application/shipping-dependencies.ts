import type { ImportFileParser } from '@mondapac/platform-import';
import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AuthorisationCheck, StepUpProofConsumer } from '../../../platform/authz';
import type { SystemActionProposer, SystemRequestRecorder } from '../../system-requests';
import type { ChangeTrail } from '../../../platform/audit/change-trail';
import type { SecurityEvents } from '../../../platform/security-events/security-events';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { CarrierBookingRepository } from './ports/carrier-booking.repository';
import type { CarrierPolicy } from './ports/carrier-policy';
import type { SheetWriter } from '../../../platform/list-export';
import type { CourierInvoiceListReader } from './ports/courier-invoice-list.reader';
import type { CourierInvoiceRepository } from './ports/courier-invoice.repository';
import type { InvoiceOrderFacts } from './ports/invoice-order-facts';
import type { CourierInvoiceLayoutRepository } from './ports/courier-invoice-layout.repository';
import type { CarrierWebhookSignature } from './ports/carrier-webhook-signature';
import type { FleetWebhookSignature } from './ports/fleet-webhook-signature';
import type { DeliveryLimits } from './ports/delivery-limits';
import type { DeliverySettingsRepository } from './ports/delivery-settings.repository';
import type { FleetRegistry } from './ports/fleet-registry';
import type { FleetSelectionRepository } from './ports/fleet-selection.repository';
import type { DeliveryQuoteRepository } from './ports/delivery-quote.repository';
import type { FleetLedgerRepository } from './ports/fleet-ledger.repository';
import type { PickupDirectory } from './ports/pickup-directory';
import type { SellerDirectory } from './ports/seller-directory';
import type { ShippingPolicy } from './ports/shipping-policy';

/** What every shipping use case may need; one object built from the same ports. */
export interface ShippingDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly policy: ShippingPolicy;
  /** The fallback cap, the price range and each fleet's highest order value, as in force now. */
  readonly limits: DeliveryLimits;
  readonly sellers: SellerDirectory;
  readonly audit: AuditWriter;
  /** Opens the review of a delivery change in Admin Inbox › System requests (area delivery). */
  readonly review: SystemRequestRecorder;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly outbox: OutboxWriter;
  readonly bookings: CarrierBookingRepository;
  readonly fleets: FleetRegistry;
  readonly selection: FleetSelectionRepository;
  readonly deliverySettings: DeliverySettingsRepository;
  readonly carrierPolicy: CarrierPolicy;
  /** The delivery quotes shown to buyers and charged at checkout. */
  readonly quotes: DeliveryQuoteRepository;
  /** The fees fleets charge the platform and the bookings that replaced the charged fleet. */
  readonly ledger: FleetLedgerRepository;
  readonly pickups: PickupDirectory;
  readonly webhookSignature: CarrierWebhookSignature;
  /** Uber Direct's status webhook signature (one header, no timestamp). */
  readonly uberWebhookSignature: FleetWebhookSignature;
  /** The test fleet's status webhook signature (outside production only; see fleet-webhook-flow). */
  readonly fakeTestWebhookSignature: FleetWebhookSignature;
  readonly securityEvents: SecurityEvents;
  /** "Last changed by" and the history of the admin settings pages, from this module's audit rows. */
  readonly trail: ChangeTrail;
}

/** What the use cases of a fleet's invoices need on top. */
export interface CourierInvoiceDependencies extends ShippingDependencies {
  /** How the columns of each fleet's invoice files were mapped. */
  readonly invoiceLayouts: CourierInvoiceLayoutRepository;
  readonly invoices: CourierInvoiceRepository;
  readonly invoiceLists: CourierInvoiceListReader;
  readonly sheetWriter: SheetWriter;
  /** The references and frozen quotes of the seller orders an invoice names (ordering). */
  readonly orderFacts: InvoiceOrderFacts;
  /** The shared isolated XLSX reader, for a fleet's invoice file. */
  readonly invoiceFileParser: ImportFileParser;
  /** Spends the admin's fresh two-step proof in the unit of Confirm and of a confirmed one's Void. */
  readonly stepUp: StepUpProofConsumer;
}

/** What the create of a fleet-selection model needs on top: it may wait for approval. */
export interface FleetModelCreateDependencies extends ShippingDependencies {
  /** Files the create for a second admin's approval (Admin Inbox › System requests). */
  readonly proposer: SystemActionProposer;
}

/**
 * What the appliers of area delivery are built from: the approving admin's keys are checked
 * through the authorisation port, before the approval's unit opens.
 */
export interface ShippingApplierDependencies extends ShippingDependencies {
  readonly authorisation: AuthorisationCheck;
}
