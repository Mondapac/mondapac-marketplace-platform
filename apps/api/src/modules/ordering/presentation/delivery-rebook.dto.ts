import { ApiProperty } from '@nestjs/swagger';
import { DELIVERY_REBOOK_OUTCOMES } from '../domain/audit';
import type { DeliveryRebookView } from '../application/use-cases/admin-rebook-delivery.use-case';

export class DeliveryRebookBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({
    enum: DELIVERY_REBOOK_OUTCOMES,
    description:
      '`booked`: another courier has it. `no-carrier`: no other fleet could take it, the flag stays. `unknown`: the fleet did not say; the part is flagged carrier-unknown.',
  })
  outcome!: string;
}

export const deliveryRebookBody = (view: DeliveryRebookView): DeliveryRebookBody => ({
  sellerOrderId: view.sellerOrderId,
  outcome: view.outcome,
});
