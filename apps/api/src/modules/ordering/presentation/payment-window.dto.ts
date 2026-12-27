import { ApiProperty } from '@nestjs/swagger';
import { lastChangedBody } from '../../../platform/audit/change-trail';
import { LastChangedDto } from '../../../platform/audit/change-trail.dto';
import { CHANGE_REASON_MAX, CHANGE_REASON_MIN } from '../../../platform/text/change-reason';
import type { PaymentWindowView } from '../application/use-cases/admin-view-payment-window.use-case';
import { MAX_PAYMENT_WINDOW_MINUTES, MIN_PAYMENT_WINDOW_MINUTES } from '../domain/payment-window';

export const PAYMENT_WINDOW_BODY_KEYS = ['minutes', 'reason', 'expectedVersion'] as const;

export class PaymentWindowRequestBody {
  @ApiProperty({
    type: 'integer',
    minimum: MIN_PAYMENT_WINDOW_MINUTES,
    maximum: MAX_PAYMENT_WINDOW_MINUTES,
    description: 'How long an order placed from now on waits for its card payment.',
  })
  minutes!: number;
  @ApiProperty({ minLength: CHANGE_REASON_MIN, maxLength: CHANGE_REASON_MAX })
  reason!: string;
  @ApiProperty({ description: 'The version read; 0 when it was never changed.' })
  expectedVersion!: number;
}

export class PaymentWindowBody {
  @ApiProperty({ type: 'integer', description: '30 while never changed.' })
  minutes!: number;
  @ApiProperty({ description: '0 while never changed.' })
  version!: number;
  @ApiProperty({ type: 'integer', description: 'The least an admin may set.' })
  minMinutes!: number;
  @ApiProperty({ type: 'integer', description: 'The most an admin may set.' })
  maxMinutes!: number;
  @ApiProperty({ nullable: true, type: String, description: 'Why it was changed last.' })
  reason!: string | null;
  @ApiProperty({
    nullable: true,
    type: 'integer',
    description:
      'How long the goods of an unpaid order are kept for it, whatever the limit. A payment after ' +
      'that goes through only while the goods are still in stock.',
  })
  stockHoldMinutes!: number | null;
  @ApiProperty({ type: LastChangedDto, nullable: true })
  lastChanged!: LastChangedDto | null;
}

export const paymentWindowBody = (view: PaymentWindowView): PaymentWindowBody => ({
  minutes: view.minutes,
  version: view.version,
  minMinutes: MIN_PAYMENT_WINDOW_MINUTES,
  maxMinutes: MAX_PAYMENT_WINDOW_MINUTES,
  reason: view.reason,
  stockHoldMinutes: view.stockHoldMinutes,
  lastChanged: lastChangedBody(view.lastChanged),
});
