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

export class OwnCustomerPushDevicesBody {
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The `applicationServerKey` to subscribe with; null when off in this Market.',
  })
  publicKey!: string | null;
  @ApiProperty({ description: 'The most devices one customer may turn on.' })
  limit!: number;
  @ApiProperty({ description: 'Whether the customer agrees to marketing notifications now.' })
  granted!: boolean;
  @ApiProperty({ type: [CustomerPushDeviceBody], description: 'The own devices, newest first.' })
  devices!: CustomerPushDeviceBody[];
}
