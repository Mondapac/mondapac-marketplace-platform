import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DELIVERY_CHECK_REASONS } from '../domain/audit';
import type { DeliveryCheckView } from '../application/use-cases/admin-mark-delivery-checked.use-case';

export const DELIVERY_CHECK_BODY_KEYS = ['reason', 'attempt'] as const;

class UnansweredCourierTryBody {
  @ApiProperty({ description: 'The courier that was asked for the delivery and never answered.' })
  fleet!: string;
  @ApiProperty({ format: 'date-time' }) askedAt!: string;
}

export class DeliveryCheckRequestBody {
  @ApiProperty({ enum: DELIVERY_CHECK_REASONS }) reason!: string;
  @ApiPropertyOptional({
    type: UnansweredCourierTryBody,
    description:
      'With not-booked: the try the admin asked the courier about, as details.openTry of the ' +
      'refusal ordering.carrier-try-open names it.',
  })
  attempt?: UnansweredCourierTryBody;
}

export class DeliveryCheckBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ enum: DELIVERY_CHECK_REASONS }) reason!: string;
}

export const deliveryCheckBody = (view: DeliveryCheckView): DeliveryCheckBody => ({
  sellerOrderId: view.sellerOrderId,
  reason: view.reason,
});
