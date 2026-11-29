import { ApiProperty } from '@nestjs/swagger';
import type { PickupReissueView } from '../application/use-cases/admin-reissue-pickup-code.use-case';

// The answer of an admin's reissue of a pickup code (BUG-016): the part and the code's state.
// Never the code itself, nor a hash.

export class PickupReissueBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'date-time', description: 'When the new code was made (UTC).' })
  issuedAt!: string;
  @ApiProperty({ description: 'Tries the seller has with the new code.' }) attemptsLeft!: number;
  @ApiProperty() locked!: boolean;
}

export const pickupReissueBody = (view: PickupReissueView): PickupReissueBody => ({
  sellerOrderId: view.sellerOrderId,
  issuedAt: view.issuedAt,
  attemptsLeft: view.attemptsLeft,
  locked: view.locked,
});
