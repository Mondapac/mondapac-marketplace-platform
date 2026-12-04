import { ApiProperty } from '@nestjs/swagger';
import type { AdminCarrierDetailView } from '../../shipping';
import type { AdminOrderDeliveryView } from '../application/use-cases/admin-view-order-delivery.use-case';
import { MoneyView } from './orders.dto';

export class AdminFleetCostBody {
  @ApiProperty({ description: 'The fleet the buyer was quoted and charged for.' })
  chargedFleet!: string;
  @ApiProperty({ description: 'The fleet that holds the booking.' }) bookedFleet!: string;
  @ApiProperty({ type: MoneyView, description: "The charged fleet's price (not the buyer's fee)." })
  chargedQuote!: MoneyView;
  @ApiProperty({ type: MoneyView, nullable: true, description: 'Null when it could not be read.' })
  bookedPrice!: MoneyView | null;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description: 'What the platform absorbs; null when the booked price is.',
  })
  absorbed!: MoneyView | null;
  @ApiProperty({ description: "The Market's cap at the time, minor units of the quote currency." })
  capMinor!: number;
  @ApiProperty({ description: 'The difference passed the cap (or could not be read).' })
  overCap!: boolean;
}

export class AdminPartDeliveryBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ description: 'The fleet that holds the booking.' }) fleet!: string;
  @ApiProperty({ enum: ['booked', 'picked-up', 'delivered', 'exception', 'cancelled'] })
  progress!: string;
  @ApiProperty({ type: String, nullable: true, description: "The carrier's last raw status code." })
  carrierStatus!: string | null;
  @ApiProperty({ description: "The fleet's own id of the delivery. Admin eyes only." })
  carrierReference!: string;
  @ApiProperty({ type: String, nullable: true, description: 'A plain https link, or null.' })
  trackingUrl!: string | null;
  @ApiProperty() proofOfDelivery!: boolean;
  @ApiProperty({ format: 'date-time' }) bookedAt!: string;
  @ApiProperty({
    format: 'date-time',
    description: 'When the platform recorded the last change of progress or status.',
  })
  updatedAt!: string;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastPolledAt!: string | null;
  @ApiProperty({ type: AdminFleetCostBody, nullable: true }) fleetCost!: AdminFleetCostBody | null;
  @ApiProperty({
    type: MoneyView,
    nullable: true,
    description: 'The fees fleets charged the platform for this delivery; null when none.',
  })
  feesPaid!: MoneyView | null;
}

export class AdminOrderDeliveryBody {
  @ApiProperty({
    description:
      'False when the admin may not see carrier detail (no shipping.carrier-delivery.view) or ' +
      'shipping failed: show "not available", never "no courier".',
  })
  available!: boolean;
  @ApiProperty({
    type: [AdminPartDeliveryBody],
    description: 'One per seller order that has a carrier booking.',
  })
  parts!: AdminPartDeliveryBody[];
}

const moneyOf = (value: { amount: bigint; currency: string }): MoneyView => ({
  amount: value.amount.toString(),
  currency: value.currency,
});

const partBody = (detail: AdminCarrierDetailView): AdminPartDeliveryBody => ({
  sellerOrderId: detail.sellerOrderId,
  fleet: detail.fleet,
  progress: detail.progress,
  carrierStatus: detail.carrierStatus,
  carrierReference: detail.carrierReference,
  trackingUrl: detail.trackingUrl,
  proofOfDelivery: detail.proofOfDelivery,
  bookedAt: detail.bookedAt.toString(),
  updatedAt: detail.updatedAt.toString(),
  lastPolledAt: detail.lastPolledAt?.toString() ?? null,
  fleetCost:
    detail.fleetCost === null
      ? null
      : {
          chargedFleet: detail.fleetCost.chargedFleet,
          bookedFleet: detail.fleetCost.bookedFleet,
          chargedQuote: moneyOf(detail.fleetCost.chargedQuote),
          bookedPrice:
            detail.fleetCost.bookedPrice === null ? null : moneyOf(detail.fleetCost.bookedPrice),
          absorbed: detail.fleetCost.absorbed === null ? null : moneyOf(detail.fleetCost.absorbed),
          capMinor: detail.fleetCost.capMinor,
          overCap: detail.fleetCost.overCap,
        },
  feesPaid: detail.feesPaid === null ? null : moneyOf(detail.feesPaid),
});

export const adminOrderDeliveryBody = (view: AdminOrderDeliveryView): AdminOrderDeliveryBody => ({
  available: view.available,
  parts: [...view.parts.values()].map(partBody),
});
