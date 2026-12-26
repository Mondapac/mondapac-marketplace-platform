import { ApiProperty } from '@nestjs/swagger';
import { PushKeysBody } from './push-devices.dto';

// Bodies of the customer's notification routes (marketing plan PR 5.5). No answer holds a push
// address or key.

export class ConfirmCustomerPushDeviceBody {
  @ApiProperty({
    description:
      '`PushSubscription.endpoint`: an https address of a known push service (FCM, Mozilla, Apple, WNS), at most 2048 characters.',
  })
  endpoint!: string;
  @ApiProperty({ type: PushKeysBody, description: '`PushSubscription.toJSON().keys`' })
  keys!: PushKeysBody;
}

export class TurnOnCustomerPushDeviceBody extends ConfirmCustomerPushDeviceBody {
  @ApiProperty({
    enum: ['phone-1'],
    description: 'The version of the words shown beside the switch: the proof of the consent.',
  })
  wording!: string;
}

export class CustomerPushDeviceBody {
  @ApiProperty({ format: 'uuid' })
  id!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: '`<browser>.<system>`, for example `chrome.android`; null when unknown.',
  })
  device!: string | null;
  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
  @ApiProperty({
    format: 'date-time',
    description: 'When the site last confirmed it; notifications end 90 days after.',
  })
  renewedAt!: string;
  @ApiProperty({
    description: 'Whether it was turned on, or last confirmed, with this very session.',
  })
  current!: boolean;
}

class QuietHoursBody {
  @ApiProperty({ description: '`HH:MM` in the time zone of the Market.' })
  from!: string;
  @ApiProperty({ description: '`HH:MM`; before `from` when the hours run past midnight.' })
  until!: string;
}

export class MarketingLimitsBody {
  @ApiProperty({
    description: 'The most marketing messages in `windowDays` days, emails and notifications.',
  })
  perWindow!: number;
  @ApiProperty()
  windowDays!: number;
  @ApiProperty({ description: 'The IANA name of the time zone of the Market.' })
  timeZone!: string;
  @ApiProperty({ type: QuietHoursBody, description: 'No marketing message leaves in these hours.' })
  quiet!: QuietHoursBody;
}

export class OwnCustomerPushDevicesBody {
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The `applicationServerKey` to subscribe with; null when off in this Market.',
  })
  publicKey!: string | null;
  @ApiProperty({ description: 'The most devices one customer may turn on.' })
  limit!: number;
  @ApiProperty({
    type: MarketingLimitsBody,
    nullable: true,
    description: 'The limits to name beside the switch; null when there are none to name now.',
  })
  marketing!: MarketingLimitsBody | null;
  @ApiProperty({ description: 'Whether the customer agrees to marketing notifications now.' })
  granted!: boolean;
  @ApiProperty({ type: [CustomerPushDeviceBody], description: 'The own devices, newest first.' })
  devices!: CustomerPushDeviceBody[];
}
