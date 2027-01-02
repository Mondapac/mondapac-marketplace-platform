import { ApiProperty } from '@nestjs/swagger';
import type { DeliveryDelayView } from '../domain/delivery-delay';

export class DeliveryDelayBody {
  @ApiProperty({ format: 'date-time', description: 'When the delivery was due.' }) dueAt!: string;
  @ApiProperty({ format: 'date-time', description: 'When the courier now expects to arrive.' })
  estimatedArrivalAt!: string;
  @ApiProperty({ description: 'Whole minutes between the two, as the courier counts them.' })
  lateMinutes!: number;
  @ApiProperty({
    description: 'The IANA zone of the delivery: show both times on its clock.',
    example: 'Australia/Brisbane',
  })
  zone!: string;
}

export const deliveryDelayBody = (delay: DeliveryDelayView): DeliveryDelayBody => ({
  dueAt: delay.dueAt.toString(),
  estimatedArrivalAt: delay.estimatedArrivalAt.toString(),
  lateMinutes: delay.lateMinutes,
  zone: delay.zone,
});
