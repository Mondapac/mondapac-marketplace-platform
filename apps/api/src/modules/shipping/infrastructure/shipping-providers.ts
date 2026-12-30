import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../../platform/list-export';
import type { FactoryProvider } from '@nestjs/common';
import type { ImportFileParser } from '@mondapac/platform-import';
import type { Clock, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import { AUDIT_WRITER, type AuditWriter } from '../../../platform/audit/audit-writer';
import { STEP_UP_CONSUMER, type StepUpProofConsumer } from '../../../platform/authz';
import { limitAdminNames } from '../../../platform/dated-limits';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { IDENTITY_FACADE, type IdentityFacade } from '../../identity';
import { deliveryLimitEntry } from '../application/delivery-limit-audit';
import {
  DELIVERY_LIMIT_ADMIN,
  type DeliveryLimitDependencies,
} from '../application/ports/delivery-limit-admin';
import { DELIVERY_LIMITS_READER, type DeliveryLimits } from '../application/ports/delivery-limits';
import {
  SHIPPING_DELIVERY_LIMIT_CANCEL_STEP_UP,
  SHIPPING_DELIVERY_LIMIT_CHANGE_STEP_UP,
} from '../contracts/step-up';
import { DELIVERY_LIMITS, deliveryLimitConflict } from '../domain/delivery-limits';
import {
  deliveryLimitOfFile,
  deliveryLimitRepository,
  StoredDeliveryLimits,
} from './stored-delivery-limits';
import { CLOCK } from '../../../platform/clock/clock.module';
import { APP_CONFIG } from '../../../platform/config/config.module';
import type { AppConfig } from '../../../platform/config/app-config';
import { CONNECTIONS, type Connections } from '../../../platform/connections/connections';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  SERVICE_AREA_READER,
  type ServiceAreaReader,
} from '../../../platform/market-config/service-area-reader';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { xlsxParser } from '../../../platform/xlsx-import/isolated-xlsx-parser';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import {
  CARRIER_BOOKING_REPOSITORY,
  type CarrierBookingRepository,
} from '../application/ports/carrier-booking.repository';
import type { CarrierGateway } from '../application/ports/carrier-gateway';
import { CARRIER_POLICY } from '../application/ports/carrier-policy';
import {
  CARRIER_WEBHOOK_SIGNATURE,
  type CarrierWebhookSignature,
} from '../application/ports/carrier-webhook-signature';
import {
  FAKE_TEST_WEBHOOK_SIGNATURE,
  UBER_WEBHOOK_SIGNATURE,
  type FleetWebhookSignature,
} from '../application/ports/fleet-webhook-signature';
import { FLEET_REGISTRY, type FleetRegistry } from '../application/ports/fleet-registry';
import {
  DELIVERY_SETTINGS_REPOSITORY,
  type DeliverySettingsRepository,
} from '../application/ports/delivery-settings.repository';
import {
  FLEET_SELECTION_REPOSITORY,
  type FleetSelectionRepository,
} from '../application/ports/fleet-selection.repository';
import {
  DELIVERY_QUOTE_REPOSITORY,
  type DeliveryQuoteRepository,
} from '../application/ports/delivery-quote.repository';
import {
  COURIER_INVOICE_REPORT_READER,
  type CourierInvoiceReportReader,
} from '../application/ports/courier-invoice-report.reader';
import {
  DELIVERY_CHANGES_READER,
  type DeliveryChangesReader,
} from '../application/ports/delivery-changes.reader';
import {
  FLEET_LEDGER_REPOSITORY,
  type FleetLedgerRepository,
} from '../application/ports/fleet-ledger.repository';
import {
  COURIER_INVOICE_FILE_PARSER,
  COURIER_INVOICE_LAYOUT_REPOSITORY,
  type CourierInvoiceLayoutRepository,
} from '../application/ports/courier-invoice-layout.repository';
import {
  COURIER_INVOICE_REPOSITORY,
  type CourierInvoiceRepository,
} from '../application/ports/courier-invoice.repository';
import {
  COURIER_INVOICE_LIST_READER,
  type CourierInvoiceListReader,
} from '../application/ports/courier-invoice-list.reader';
import { INVOICE_ORDER_FACTS } from '../application/ports/invoice-order-facts';
import { PICKUP_DIRECTORY, type PickupDirectory } from '../application/ports/pickup-directory';
import { SELLER_DIRECTORY, type SellerDirectory } from '../application/ports/seller-directory';
import { SHIPPING_POLICY, type ShippingPolicy } from '../application/ports/shipping-policy';
import { CircuitBreaker } from './circuit-breaker';
import { PrismaCourierInvoiceReportReader } from './prisma-courier-invoice-report.reader';
import { PrismaDeliveryChangesReader } from './prisma-delivery-changes.reader';
import { ConfigCarrierPolicy } from './config-carrier-policy';
import { ConfigShippingPolicy } from './config-shipping-policy';
import { ConfigUberDirectPolicy } from './config-uber-direct-policy';
import { ConfigDoorDashDrivePolicy } from './config-doordash-drive-policy';
import { ConfigZoom2uPolicy } from './config-zoom2u-policy';
import { ConfigAusPostPolicy } from './config-auspost-policy';
import { AusPostCarrier } from './auspost-carrier';
import { AusPostHttpClient } from './auspost-http-client';
import { DriveHttpClient } from './drive-http-client';
import { FakeTestCarrier, fakeTestSettingsOf } from './fake-test-carrier';
import {
  couriersKnownFrom,
  courierKeysFrom,
  fixedWebhookSecrets,
  webhookSecretsFrom,
} from './courier-keys';
import { capabilitiesOf } from './fleet-config';
import { StaticFleetRegistry } from './fleet-registry';
import { SwitchedCarrier } from './switched-carrier';
import {
  courierOfFleet,
  LiveCourierSwitches,
} from '../../../platform/market-config/courier-switches';
import { UberWebhookSignature } from './uber-webhook-signature';
import { DriveWebhookSignature } from './drive-webhook-signature';
import { MondapacDriveCarrier } from './mondapac-drive-carrier';
import { PrismaCarrierBookingRepository } from './prisma-carrier-booking.repository';
import { LateBoundInvoiceOrderFacts } from './late-bound-invoice-order-facts';
import { PrismaCourierInvoiceListReader } from './prisma-courier-invoice-list.reader';
import { PrismaCourierInvoiceRepository } from './prisma-courier-invoice.repository';
import { PrismaCourierInvoiceLayoutRepository } from './prisma-courier-invoice-layout.repository';
import { PrismaDeliverySettingsRepository } from './prisma-delivery-settings.repository';
import { PrismaFleetSelectionRepository } from './prisma-fleet-selection.repository';
import { PrismaDeliveryQuoteRepository } from './prisma-delivery-quote.repository';
import { PrismaFleetLedgerRepository } from './prisma-fleet-ledger.repository';
import { SellersPickupDirectory } from './sellers-pickup-directory';
import { SellersSellerDirectory } from './sellers-seller-directory';
import { UberDirectCarrier } from './uber-direct-carrier';
import { UberDirectHttpClient } from './uber-direct-http-client';
import { DoorDashDriveCarrier } from './doordash-drive-carrier';
import { DoorDashDriveHttpClient } from './doordash-drive-http-client';
import { Zoom2uCarrier } from './zoom2u-carrier';
import { Zoom2uHttpClient } from './zoom2u-http-client';

/** Binds the ports of shipping. Only this layer may reach `PrismaService`. */
export const shippingProviders: readonly FactoryProvider[] = [
  {
    provide: DELIVERY_LIMITS_READER,
    inject: [MarketRegistry, PrismaService, UNIT_OF_WORK, CLOCK],
    useFactory: (
      markets: MarketRegistry,
      prisma: PrismaService,
      unitOfWork: UnitOfWork,
      clock: Clock,
    ): DeliveryLimits =>
      new StoredDeliveryLimits(markets, deliveryLimitRepository(prisma), unitOfWork, clock),
  },
  {
    provide: DELIVERY_LIMIT_ADMIN,
    inject: [
      MarketRegistry,
      PrismaService,
      UNIT_OF_WORK,
      CLOCK,
      ID_GENERATOR,
      STEP_UP_CONSUMER,
      AUDIT_WRITER,
      IDENTITY_FACADE,
    ],
    useFactory: (
      markets: MarketRegistry,
      prisma: PrismaService,
      unitOfWork: UnitOfWork,
      clock: Clock,
      ids: IdGenerator,
      stepUp: StepUpProofConsumer,
      audit: AuditWriter,
      identity: IdentityFacade,
    ): DeliveryLimitDependencies => {
      const currency = (market: MarketContext) => markets.get(market.marketId).defaultCurrency;
      return {
        unitOfWork,
        clock,
        ids,
        stepUp,
        repository: deliveryLimitRepository(prisma),
        definitions: DELIVERY_LIMITS,
        fileAmount: (market, setting) => deliveryLimitOfFile(markets, market, setting),
        currency,
        stepUpActions: {
          change: SHIPPING_DELIVERY_LIMIT_CHANGE_STEP_UP,
          cancel: SHIPPING_DELIVERY_LIMIT_CANCEL_STEP_UP,
        },
        record: (context, decision) =>
          audit.record(context, deliveryLimitEntry(decision, currency(context.market))),
        namesOf: limitAdminNames(identity),
        conflictOf: deliveryLimitConflict,
      };
    },
  },
  {
    provide: DELIVERY_QUOTE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DeliveryQuoteRepository =>
      new PrismaDeliveryQuoteRepository(prisma),
  },
  {
    provide: COURIER_INVOICE_REPORT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CourierInvoiceReportReader =>
      new PrismaCourierInvoiceReportReader(prisma),
  },
  {
    provide: DELIVERY_CHANGES_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DeliveryChangesReader =>
      new PrismaDeliveryChangesReader(prisma),
  },
  {
    provide: FLEET_LEDGER_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): FleetLedgerRepository =>
      new PrismaFleetLedgerRepository(prisma),
  },
  {
    provide: COURIER_INVOICE_LAYOUT_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CourierInvoiceLayoutRepository =>
      new PrismaCourierInvoiceLayoutRepository(prisma),
  },
  {
    provide: COURIER_INVOICE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CourierInvoiceRepository =>
      new PrismaCourierInvoiceRepository(prisma),
  },
  {
    // The list exports (CSV and XLSX): every cell a string value, never a formula.
    provide: SHEET_WRITER,
    useFactory: (): SheetWriter => new ExceljsSheetWriter(),
  },
  {
    provide: COURIER_INVOICE_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CourierInvoiceListReader =>
      new PrismaCourierInvoiceListReader(prisma),
  },
  {
    provide: INVOICE_ORDER_FACTS,
    useFactory: (): LateBoundInvoiceOrderFacts => new LateBoundInvoiceOrderFacts(),
  },
  {
    // The shared isolated XLSX reader: size, zip bomb, macro, formula and time limits.
    provide: COURIER_INVOICE_FILE_PARSER,
    useFactory: (): ImportFileParser => xlsxParser,
  },
  {
    provide: SHIPPING_POLICY,
    inject: [MarketRegistry, SERVICE_AREA_READER],
    useFactory: (markets: MarketRegistry, areas: ServiceAreaReader): ShippingPolicy =>
      new ConfigShippingPolicy(markets, areas),
  },
  {
    provide: SELLER_DIRECTORY,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): SellerDirectory => new SellersSellerDirectory(sellers),
  },
  {
    provide: CARRIER_BOOKING_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CarrierBookingRepository =>
      new PrismaCarrierBookingRepository(prisma),
  },
  {
    provide: CARRIER_POLICY,
    inject: [MarketRegistry, SERVICE_AREA_READER, CONNECTIONS, LiveCourierSwitches],
    useFactory: (
      markets: MarketRegistry,
      areas: ServiceAreaReader,
      connections: Connections,
      switches: LiveCourierSwitches,
    ): ConfigCarrierPolicy =>
      new ConfigCarrierPolicy(
        markets,
        areas,
        courierKeysFrom(connections, 'mondapac-drive'),
        (marketId) => switches.isOn(marketId, 'mondapac-drive'),
        couriersKnownFrom(switches, connections),
      ),
  },
  {
    provide: FLEET_SELECTION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): FleetSelectionRepository =>
      new PrismaFleetSelectionRepository(prisma),
  },
  {
    provide: DELIVERY_SETTINGS_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DeliverySettingsRepository =>
      new PrismaDeliverySettingsRepository(prisma),
  },
  {
    // One gateway per fleet. Mondapac Drive, Uber Direct, Zoom2u, DoorDash Drive and Australia Post are registered
    // here. The fake is for tests and development: it is
    // never registered in production and is on only where a Market's `shipping.fleets` lists it.
    provide: FLEET_REGISTRY,
    inject: [CARRIER_POLICY, MarketRegistry, APP_CONFIG, CLOCK, CONNECTIONS, LiveCourierSwitches],
    useFactory: (
      policy: ConfigCarrierPolicy,
      markets: MarketRegistry,
      config: AppConfig,
      clock: Clock,
      connections: Connections,
      switches: LiveCourierSwitches,
    ): FleetRegistry => {
      // Each gets new orders only while an admin has it switched on AND its settings and keys are there.
      const couriers: CarrierGateway[] = [
        new MondapacDriveCarrier(policy, new DriveHttpClient(new CircuitBreaker(clock)), clock),
        new UberDirectCarrier(
          new ConfigUberDirectPolicy(markets, courierKeysFrom(connections, 'uber-direct')),
          new UberDirectHttpClient(new CircuitBreaker(clock), clock),
          clock,
        ),
        new Zoom2uCarrier(
          new ConfigZoom2uPolicy(markets, courierKeysFrom(connections, 'zoom2u')),
          new Zoom2uHttpClient(new CircuitBreaker(clock)),
          clock,
        ),
        new DoorDashDriveCarrier(
          new ConfigDoorDashDrivePolicy(markets, courierKeysFrom(connections, 'doordash-drive')),
          new DoorDashDriveHttpClient(new CircuitBreaker(clock), clock),
          clock,
        ),
        new AusPostCarrier(
          new ConfigAusPostPolicy(markets, courierKeysFrom(connections, 'auspost')),
          new AusPostHttpClient(new CircuitBreaker(clock)),
          clock,
        ),
      ];
      const gateways = couriers.map((carrier) => {
        const courier = courierOfFleet(carrier.fleet)!;
        return new SwitchedCarrier(carrier, ({ marketId }) => switches.isOn(marketId, courier));
      }) as CarrierGateway[];
      if (config.nodeEnv !== 'production') {
        gateways.push(
          new FakeTestCarrier(
            (market) => {
              const entry = policy.fleetEntry(market.marketId, 'fake_test');
              return entry === undefined
                ? null
                : capabilitiesOf('fake_test', entry, markets.get(market.marketId).defaultCurrency, {
                    idempotentBooking: true,
                    supportsWindow: true,
                  });
            },
            {
              settingsOf: (market) =>
                fakeTestSettingsOf(policy.fleetEntry(market.marketId, 'fake_test')?.settings),
            },
          ),
        );
      }
      return new StaticFleetRegistry(gateways);
    },
  },
  {
    provide: CARRIER_WEBHOOK_SIGNATURE,
    inject: [CONNECTIONS, CLOCK],
    useFactory: (connections: Connections, clock: Clock): CarrierWebhookSignature =>
      new DriveWebhookSignature(webhookSecretsFrom(connections, 'mondapac-drive'), clock),
  },
  {
    provide: UBER_WEBHOOK_SIGNATURE,
    inject: [CONNECTIONS],
    useFactory: (connections: Connections): FleetWebhookSignature =>
      new UberWebhookSignature(webhookSecretsFrom(connections, 'uber-direct')),
  },
  {
    // The test fleet's webhook (end-to-end tests): one secret for every hosted Market, and none
    // in production, where the config refuses FAKE_TEST_FLEET_WEBHOOK_SECRET and the test fleet
    // is not registered, so the route answers 404 there whatever it is sent.
    provide: FAKE_TEST_WEBHOOK_SIGNATURE,
    inject: [APP_CONFIG],
    useFactory: (config: AppConfig): FleetWebhookSignature => {
      const secret = config.nodeEnv === 'production' ? null : config.fakeTestFleetWebhookSecret;
      return new UberWebhookSignature(
        fixedWebhookSecrets(
          secret === null
            ? {}
            : Object.fromEntries(config.hostedMarkets.map((market) => [market, secret])),
        ),
      );
    },
  },
  {
    provide: PICKUP_DIRECTORY,
    inject: [SELLERS_FACADE, MarketRegistry],
    useFactory: (sellers: SellersFacade, markets: MarketRegistry): PickupDirectory =>
      new SellersPickupDirectory(sellers, markets),
  },
];
