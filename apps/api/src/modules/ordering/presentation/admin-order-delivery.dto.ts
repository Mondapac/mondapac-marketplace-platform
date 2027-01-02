import { ApiProperty } from '@nestjs/swagger';
import type { AdminCarrierDetailView } from '../../shipping';
import type { AdminOrderDeliveryView } from '../application/use-cases/admin-view-order-delivery.use-case';
import { DeliveryDelayBody, deliveryDelayBody } from './delivery-delay.dto';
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

const chargedMoney = (description: string) => ({ type: MoneyView, nullable: true, description });

export class AdminCourierChargesBody {
  @ApiProperty(chargedMoney('The trip of the courier that has, or last had, the delivery.'))
  delivery!: MoneyView | null;
  @ApiProperty(chargedMoney('Its waiting time.')) waiting!: MoneyView | null;
  @ApiProperty(chargedMoney('Its cancellation.')) cancellation!: MoneyView | null;
  @ApiProperty(chargedMoney('Money it gave back: below zero.')) credit!: MoneyView | null;
  @ApiProperty(chargedMoney('Everything charged by couriers that were replaced.'))
  replaced!: MoneyView | null;
  @ApiProperty({ type: MoneyView, description: 'The sum of all of them, tax included.' })
  total!: MoneyView;
  @ApiProperty(chargedMoney('The courier quote the buyer was charged for; null when none is kept.'))
  quote!: MoneyView | null;
  @ApiProperty({ description: "The charges passed the quote by more than the Market's cap." })
  overCap!: boolean;
}

export class AdminHandoverProofBody {
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['pin', 'photo'],
    description: 'Null when it was handed over without a PIN or a photo.',
  })
  method!: string | null;
  @ApiProperty({ description: 'The delivery attempt that succeeded, from 1.' }) attempt!: number;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'The reading at the door of chilled or frozen goods, in Celsius.',
  })
  temperatureCelsius!: number | null;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the proof was taken; null without a PIN or a photo.',
  })
  recordedAt!: string | null;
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
  @ApiProperty({
    type: AdminHandoverProofBody,
    nullable: true,
    description: 'How it was handed over, when the fleet says so. Never the PIN or the photo.',
  })
  proof!: AdminHandoverProofBody | null;
  @ApiProperty({
    type: DeliveryDelayBody,
    nullable: true,
    description: 'The last delay the fleet reported; it stays after the delivery is over.',
  })
  delay!: DeliveryDelayBody | null;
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
  @ApiProperty({
    type: AdminCourierChargesBody,
    nullable: true,
    description: 'What the courier says it charged, by kind; null while it told nothing.',
  })
  charges!: AdminCourierChargesBody | null;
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

const chargesBody = (
  charges: NonNullable<AdminCarrierDetailView['charges']>,
): AdminCourierChargesBody => {
  const orNull = (value: typeof charges.quote) => (value === null ? null : moneyOf(value));
  return {
    delivery: orNull(charges.delivery),
    waiting: orNull(charges.waiting),
    cancellation: orNull(charges.cancellation),
    credit: orNull(charges.credit),
    replaced: orNull(charges.replaced),
    total: moneyOf(charges.total),
    quote: orNull(charges.quote),
    overCap: charges.overCap,
  };
};

const partBody = (detail: AdminCarrierDetailView): AdminPartDeliveryBody => ({
  sellerOrderId: detail.sellerOrderId,
  fleet: detail.fleet,
  progress: detail.progress,
  carrierStatus: detail.carrierStatus,
  carrierReference: detail.carrierReference,
  trackingUrl: detail.trackingUrl,
  proofOfDelivery: detail.proofOfDelivery,
  proof:
    detail.proof === null
      ? null
      : {
          method: detail.proof.method,
          attempt: detail.proof.attempt,
          temperatureCelsius: detail.proof.temperatureCelsius,
          recordedAt: detail.proof.recordedAt?.toString() ?? null,
        },
  delay: detail.delay === null ? null : deliveryDelayBody(detail.delay),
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
  charges: detail.charges === null ? null : chargesBody(detail.charges),
});

export const adminOrderDeliveryBody = (view: AdminOrderDeliveryView): AdminOrderDeliveryBody => ({
  available: view.available,
  parts: [...view.parts.values()].map(partBody),
});
