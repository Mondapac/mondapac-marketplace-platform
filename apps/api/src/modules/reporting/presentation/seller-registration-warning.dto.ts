import { ApiProperty } from '@nestjs/swagger';
import type { SellerRegistrationWarningAnswer } from '../application/use-cases/view-seller-registration-warning.use-case';
import { REGISTRATION_WARNING_STATES } from '../domain/registration-warning';

/** Money is a decimal string of minor units (an integer may not fit a JSON number). */
export class RegistrationWarningBody {
  @ApiProperty({
    enum: REGISTRATION_WARNING_STATES,
    description:
      '`reached`: the last 12 months are at the limit; `near`: at the share of it that warns; ' +
      '`expected`: only the next 12 months would be.',
  })
  state!: string;
  @ApiProperty({ description: 'The limit from which a business must register, without tax.' })
  threshold!: string;
  @ApiProperty({ description: 'Sales on the platform in the last 12 months, without tax.' })
  lastTwelveMonths!: string;
  @ApiProperty({
    description: 'What the sales of the last `projectedFromDays` days make in a year.',
  })
  nextTwelveMonths!: string;
  @ApiProperty() projectedFromDays!: number;
  @ApiProperty({ description: 'Whether refunds are taken off both amounts.' })
  refundsSubtracted!: boolean;
}

export class SellerRegistrationWarningBody {
  @ApiProperty({ description: 'ISO 4217 code of every amount.' }) currency!: string;
  @ApiProperty({
    type: RegistrationWarningBody,
    nullable: true,
    description: 'Null: nothing to say. It never means that the seller need not register.',
  })
  warning!: RegistrationWarningBody | null;
}

export const sellerRegistrationWarningBody = ({
  currency,
  warning,
}: SellerRegistrationWarningAnswer): SellerRegistrationWarningBody => ({
  currency,
  warning:
    warning === null
      ? null
      : {
          state: warning.state,
          threshold: warning.threshold.toString(),
          lastTwelveMonths: warning.lastTwelveMonths.toString(),
          nextTwelveMonths: warning.nextTwelveMonths.toString(),
          projectedFromDays: warning.projectedFromDays,
          refundsSubtracted: warning.refundsSubtracted,
        },
});
