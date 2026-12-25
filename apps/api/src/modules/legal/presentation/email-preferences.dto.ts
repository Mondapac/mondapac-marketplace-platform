import { ApiProperty, PartialType } from '@nestjs/swagger';
import { KIND_WORDINGS, type ConsentWording, type EmailKind } from '../domain/marketing-consent';
import type { EmailPreferencesView } from '../application/use-cases/view-email-preferences.use-case';

// Bodies of the email preferences routes.

/** The choice per kind, as the API answers it. */
export class EmailKindsBody implements Readonly<Record<EmailKind, boolean>> {
  @ApiProperty({ description: 'Discounts, special days and coupons.' })
  offers!: boolean;
  @ApiProperty({ description: 'New stores, new products and ideas.' })
  news!: boolean;
  @ApiProperty({ description: 'The reminder of a cart left with something in it.' })
  'cart-reminders'!: boolean;
  @ApiProperty({ description: 'The invitation to review an order.' })
  'review-requests'!: boolean;
}

/** The kinds that change. */
export class EmailKindsRequest extends PartialType(EmailKindsBody) {}

export class EmailPreferencesRequest {
  @ApiProperty({
    required: false,
    description:
      'true: the customer agrees to receive marketing email; false: withdraws it. Not together with `kinds`.',
  })
  marketing?: boolean;
  @ApiProperty({
    required: false,
    enum: ['sign-up', 'account'],
    default: 'account',
    description:
      'Where the choice was made: the unticked box of the sign-up page (sent right after sign-up) or the account page.',
  })
  source?: 'sign-up' | 'account';
  @ApiProperty({
    required: false,
    type: EmailKindsRequest,
    description:
      'The kinds of marketing email that change, each true or false; the others stay as they are. ' +
      'Refused while the Market offers one choice for all.',
  })
  kinds?: EmailKindsRequest;
  @ApiProperty({
    required: false,
    enum: KIND_WORDINGS,
    description: 'The version of the words the customer saw; required with `kinds`.',
  })
  wording?: ConsentWording;
}

export class EmailPreferencesBody {
  @ApiProperty({ description: 'Whether the customer agreed to receive marketing email.' })
  marketing!: boolean;
  @ApiProperty({
    type: EmailKindsBody,
    nullable: true,
    description: 'The choice per kind; null while the Market offers one choice for all.',
  })
  kinds!: EmailKindsBody | null;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description: 'When the choice last changed; null when the customer never chose.',
  })
  changedAt!: string | null;
}

export const emailPreferencesBody = (view: EmailPreferencesView): EmailPreferencesBody => ({
  marketing: view.marketing,
  kinds: view.kinds,
  changedAt: view.changedAt?.toString() ?? null,
});
