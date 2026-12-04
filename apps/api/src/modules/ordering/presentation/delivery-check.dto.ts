import { ApiProperty } from '@nestjs/swagger';
import { DELIVERY_CHECK_REASONS } from '../domain/audit';
import type { DeliveryCheckView } from '../application/use-cases/admin-mark-delivery-checked.use-case';

export const DELIVERY_CHECK_BODY_KEYS = ['reason'] as const;

export class DeliveryCheckRequestBody {
  @ApiProperty({ enum: DELIVERY_CHECK_REASONS }) reason!: string;
}

export class DeliveryCheckBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ enum: DELIVERY_CHECK_REASONS }) reason!: string;
}

export const deliveryCheckBody = (view: DeliveryCheckView): DeliveryCheckBody => ({
  sellerOrderId: view.sellerOrderId,
  reason: view.reason,
});
